/* ONE role check for the Performance tab's campaign / ad on/off switch AND
   "Pause dates" (#96), used on the server by both.
   Owner 12/16/2026 (#97): "Please turn that option for them [client success
   coaches] and for the media buyers"; 06:21 on Pause dates: "Yes, them too".
   Roles as the dashboard has them (Settings → Users):
     admin       = owner + admins
     editor      = Client Success Coach
     media_buyer = Media Buyer
   Every other role (sales, closer, setter, va, no role) is refused. */
export const SWITCH_ROLES = ["admin", "editor", "media_buyer"] as const;
export const canSwitch = (role: string | null | undefined): boolean => (SWITCH_ROLES as readonly string[]).includes(String(role ?? ""));
export const roleLabel = (role: string | null | undefined): string =>
  role === "admin" ? "admin" : role === "editor" ? "coach" : role === "media_buyer" ? "media buyer" : String(role ?? "no role");
