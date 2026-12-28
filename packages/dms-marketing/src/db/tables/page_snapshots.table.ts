import {
  Field,
  Index,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import type { SnapshotColorScheme, SnapshotLayout } from "@/types";

export const pageSnapshotsTableName = "marketing_page_snapshots";

/**
 * Compound index for `listCaptures` (every pages list of a site with
 * snapshots on): it holds each field that read filters on or returns, so
 * MongoDB answers from the index and loads no stored page. A field that
 * `listCaptures` returns belongs in this group.
 */
const CAPTURES_LIST_INDEX = "websiteId_url_layout_documentWidth_capturedAt";

/**
 * One captured rendering per (website, path, layout) — the backdrop a
 * heatmap is drawn over, keyed by the hash of that triple. The one marketing
 * table holding page content: opt-in per website, form values masked at
 * capture, replaced when it ages, pruned on its own retention.
 */
@RegisterTable(pageSnapshotsTableName, TENANT_SCHEMA_NAME)
export class PageSnapshot extends Table {
  @Index({ group: CAPTURES_LIST_INDEX })
  @Index()
  @Field("string")
  declare websiteId: string;

  @Index({ group: CAPTURES_LIST_INDEX })
  @Field("string")
  declare url: string;

  @Index({ group: CAPTURES_LIST_INDEX })
  @Field("string")
  declare layout: SnapshotLayout;

  /** Where the page was captured — what "open in a new tab" targets. */
  @Field("string")
  declare origin: string;

  @Field("number")
  declare viewportWidth: number;

  @Field("number")
  declare viewportHeight: number;

  @Index({ group: CAPTURES_LIST_INDEX })
  @Field("number")
  declare documentWidth: number;

  @Field("number")
  declare documentHeight: number;

  @Field("string")
  declare colorScheme?: SnapshotColorScheme;

  /** Indexed on its own as well: the retention prune bounds on it alone. */
  @Index({ group: CAPTURES_LIST_INDEX })
  @Index()
  @Field("date")
  declare capturedAt: Date;

  /** Serialized size before compression; on a capture refused as too
   * heavy, the size it was refused at (the upload's, compressed when the
   * browser compressed it). */
  @Field("number")
  declare bytes: number;

  /**
   * Whether the capture marked a scroll root (`data-marketing-scroll-root`).
   * Absent on captures stored before captures recorded it — replaced early
   * on a page the tracker sees scrolling an inner container. A declared
   * snapshot records it from its document, as a capture does.
   */
  @Field("boolean")
  declare scrollRoot?: boolean;

  /** Gzipped document, base64. */
  @Field("string")
  declare html: string;
}
