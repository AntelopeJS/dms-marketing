import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Logging } from "@antelopejs/interface-core/logging";
import { IsDuplicateKeyError } from "@antelopejs/interface-database";
import type { MarketingImportsModel } from "@/db";
import type { MarketingImport } from "@/db/tables/marketing_imports.table";

const CLAIM_RENEW_MS = 5000;
const CLAIM_POLL_MS = 1000;
/** How many reads must find the token unchanged before a takeover. */
const CLAIM_STALE_POLLS = 30;
/**
 * How many claim inserts may lose to a row gone before the owner read. Each
 * loss needs another call to insert and release the claim in between; a row
 * the read cannot see, such as one under another tenant, fails every insert,
 * and the attempt answers `unseen` once the tries run out.
 */
const CLAIM_INSERT_TRIES = 3;

/** The website claim, renewed in the background for as long as a replay runs. */
export interface ImportClaim {
  /** False once another instance took the claim over from this one. */
  isHeld(): boolean;
  /** Stops renewing and deletes the claim. */
  release(): Promise<void>;
}

/** Why a call stops once another one took its import over. */
export function overtaken(): Error {
  return new Error("another instance took the website claim over");
}

/**
 * The import row as the call that replays it writes it: each write expects the
 * fence the last one left, and no longer lands once another call resumed the
 * import and replaced it.
 */
export class ImportRow {
  constructor(
    private readonly imports: MarketingImportsModel,
    readonly id: string,
    private fence: string,
  ) {}

  /** Resolves to false when another call replaced the fence. */
  async write(
    patch: Parameters<MarketingImportsModel["writeFenced"]>[3],
  ): Promise<boolean> {
    const next = randomUUID();
    const held = await this.imports.writeFenced(
      this.id,
      this.fence,
      next,
      patch,
    );
    if (held) this.fence = next;
    return held;
  }

  /** Throws once another call replaced the fence. */
  async requireHeld(): Promise<void> {
    const stored = await this.imports.get(this.id);
    if (stored?.fence !== this.fence) throw overtaken();
  }
}

export type ClaimAttempt =
  | { kind: "held"; claim: ImportClaim }
  | { kind: "owned"; owner: MarketingImport }
  | { kind: "unseen" };

function holdClaim(
  imports: MarketingImportsModel,
  claimId: string,
  claimed: string,
): ImportClaim {
  let token: string | undefined = claimed;
  let renewal: Promise<void> = Promise.resolve();
  const renew = async () => {
    if (!token) return;
    try {
      const next = await imports.swapClaim(claimId, token);
      if (next) {
        token = next;
        return;
      }
      const stored = await imports.get(claimId);
      if (stored?.claimToken !== token) token = undefined;
    } catch (error) {
      Logging.Warn("[dms-marketing] import claim renewal failed:", error);
    }
  };
  const timer = setInterval(() => {
    renewal = renewal.then(renew);
  }, CLAIM_RENEW_MS);
  timer.unref();
  return {
    isHeld: () => token !== undefined,
    async release() {
      clearInterval(timer);
      await renewal;
      if (token) await imports.releaseClaim(claimId, token);
    },
  };
}

/**
 * Judges a claim by its token alone: a holder that stopped, wherever it stopped,
 * no longer changes it, and a slow holder still does however long its replay
 * takes. No clocks are compared between instances.
 */
async function watchClaim(
  imports: MarketingImportsModel,
  owner: MarketingImport,
): Promise<"released" | "renewed" | "stopped"> {
  for (let poll = 0; poll < CLAIM_STALE_POLLS; poll += 1) {
    await sleep(CLAIM_POLL_MS);
    const current = await imports.get(owner._id);
    if (!current) return "released";
    if (current.claimToken !== owner.claimToken) return "renewed";
  }
  return "stopped";
}

/**
 * A claim whose import finished, whose holder stopped or has yet to release
 * it: a holder ignores a failed release once the import row says done.
 */
async function ownerFinished(
  imports: MarketingImportsModel,
  owner: MarketingImport,
): Promise<boolean> {
  const row = await imports.get(`${owner.websiteId}:${owner.importId}`);
  return row?.status === "done";
}

/**
 * Claims the website for an import. A plain insert elects one writer per website
 * across instances. When another instance holds the claim for this same import,
 * waits until it either renews the claim, which answers that it is alive, or
 * stays silent long enough to take the claim over and resume.
 *
 * @param claimRow The reserved claim row, without its token
 * @param watchesAny Whether to watch any holder and to delete the claim of one
 * that stopped, which leaves the row naming its holder. A removal does, also when
 * the holder's import is done: it deletes the row that says so
 */
export async function acquireClaim(
  imports: MarketingImportsModel,
  claimRow: Pick<
    MarketingImport,
    | "_id"
    | "websiteId"
    | "importId"
    | "status"
    | "sessions"
    | "events"
    | "dropped"
    | "startedAt"
    | "ledgered"
  >,
  watchesAny = false,
): Promise<ClaimAttempt> {
  const token = randomUUID();
  const held = (current: string): ClaimAttempt => ({
    kind: "held",
    claim: holdClaim(imports, claimRow._id, current),
  });
  let releasedBeforeRead = 0;
  for (;;) {
    let failure: unknown;
    try {
      await imports.insert({ ...claimRow, claimToken: token });
      return held(token);
    } catch (error) {
      failure = error;
    }
    const owner = await imports.get(claimRow._id);
    if (!owner && IsDuplicateKeyError(failure)) {
      if (++releasedBeforeRead < CLAIM_INSERT_TRIES) continue;
      return { kind: "unseen" };
    }
    if (!owner?.claimToken) throw failure;
    if (owner.claimToken === token) return held(token);
    if (!watchesAny && (await ownerFinished(imports, owner))) {
      await imports.releaseClaim(owner._id, owner.claimToken).catch(() => {});
    } else if (
      !watchesAny &&
      (owner.importId !== claimRow.importId || !owner.ledgered)
    ) {
      return { kind: "owned", owner };
    } else {
      const seen = await watchClaim(imports, owner);
      if (seen === "renewed") return { kind: "owned", owner };
      if (seen === "stopped" && watchesAny) {
        await imports.releaseClaim(owner._id, owner.claimToken).catch(() => {});
      } else if (seen === "stopped") {
        const taken = await imports.swapClaim(owner._id, owner.claimToken);
        return taken ? held(taken) : { kind: "owned", owner };
      }
    }
  }
}

/** Whether a purge or a deletion holds the claim, which no import id names. */
export function isRemovalClaim(owner: MarketingImport): boolean {
  return owner.importId === "";
}

/**
 * Claims the website for a purge or a deletion, so that no import writes into it
 * meanwhile: an import finds a holder that does not run its own id, and is
 * refused. Any holder found is watched, so one that stopped never keeps an owner
 * from removing data.
 *
 * @returns `unseen` when a row the tenant cannot read takes the claim's id: no
 * import of the tenant can claim the website either
 */
export function claimForRemoval(
  imports: MarketingImportsModel,
  websiteId: string,
): Promise<ClaimAttempt> {
  return acquireClaim(
    imports,
    {
      _id: `${websiteId}:`,
      websiteId,
      importId: "",
      status: "running",
      sessions: 0,
      events: 0,
      dropped: 0,
      startedAt: new Date(),
      ledgered: true,
    },
    true,
  );
}
