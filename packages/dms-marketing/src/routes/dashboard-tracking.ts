import {
  Context,
  Controller,
  HTTPResult,
  Post,
  type RequestContext,
} from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { GetClientBaseUrl } from "@antelopejs/interface-dms/client-base-url";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { AuthTenantMember } from "@antelopejs/interface-dms/guards";
import { getRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import { getConfig } from "@/config";
import { WebsitesModel } from "@/db";
import {
  type DashboardHosts,
  provisionDashboardWebsite,
} from "@/services/dashboard-tracking";
import {
  forgetAcceptedSources,
  requestSourceHostname,
} from "@/services/origin-guard";
import { deleteSnapshots } from "@/services/snapshots";
import { invalidateWebsiteCache } from "@/services/website-cache";
import { isValidHostname, normalizeHostname } from "@/services/website-hosts";
import {
  API_BASE_PATH,
  HTTP_BAD_REQUEST,
  HTTP_NOT_FOUND,
} from "@/types/constants";

const NOT_FOUND_MESSAGE = "$page.marketing.errors.website_not_found";
const INVALID_HOSTNAME_MESSAGE = "$page.marketing.errors.invalid_hostname";

/** The host of the address the DMS configuration gives the dashboard. */
async function configuredHostname(): Promise<string | undefined> {
  const hostname = normalizeHostname((await GetClientBaseUrl()) ?? "");
  return isValidHostname(hostname) ? hostname : undefined;
}

async function isTenantOwner(user: User, tenantId: string): Promise<boolean> {
  const member = await GetModel(TenantMemberModel, tenantId).getByUser(
    user._id,
  );
  return member?.isTenantOwner === true;
}

async function dashboardHosts(
  hostname: string,
  user: User,
  tenantId: string,
): Promise<DashboardHosts> {
  const configured = await configuredHostname();
  const vouched =
    hostname === configured || (await isTenantOwner(user, tenantId));
  return { configured, ...(vouched && { vouched: hostname }) };
}

/**
 * What the dashboard's own tag asks once a user is signed in (see the
 * frontend's dashboard-tracking plugin): the website its pages report to,
 * provisioned for the caller's tenant on first use. Any member: everyone's
 * dashboard use is measured, not only the owners'. Answers 404 while
 * `dashboardTracking` is off, as if the route did not exist.
 *
 * The host is the one the browser stamps on the request (Origin, else
 * Referer, which the frontend server relays): the same header collect checks
 * the beacons against. It joins the site's hosts when the configuration names
 * it or an owner opens the dashboard there. A member on another host gets the
 * site as it is, and its owners see that host among the refused ones.
 */
export class DashboardTrackingController extends Controller(
  `${API_BASE_PATH}/dashboard-tracking`,
) {
  @Post("")
  async provision(
    @AuthTenantMember() user: User,
    @Context() context: RequestContext,
  ) {
    const config = getConfig().dashboardTracking;
    if (!config.enabled) {
      throw new HTTPResult(HTTP_NOT_FOUND, NOT_FOUND_MESSAGE);
    }
    const source = requestSourceHostname(context.rawRequest.headers);
    const hostname = source ? normalizeHostname(source) : "";
    if (!isValidHostname(hostname)) {
      throw new HTTPResult(HTTP_BAD_REQUEST, INVALID_HOSTNAME_MESSAGE);
    }
    const tenantId = getRequestTenantId(context);
    const provisioning = await provisionDashboardWebsite(
      GetModel(WebsitesModel),
      tenantId,
      await dashboardHosts(hostname, user, tenantId),
      config,
    );
    if (!provisioning) {
      throw new HTTPResult(HTTP_NOT_FOUND, NOT_FOUND_MESSAGE);
    }
    const { website, changed, snapshotsChanged } = provisioning;
    if (snapshotsChanged) {
      await deleteSnapshots(website.tenantId, website._id);
    }
    if (changed) {
      invalidateWebsiteCache(website._id);
      forgetAcceptedSources(website);
    }
    return { websiteId: website._id };
  }
}
