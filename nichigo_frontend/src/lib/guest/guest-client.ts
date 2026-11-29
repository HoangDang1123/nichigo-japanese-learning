import { guestApi, isGuestIdentityLost } from "../../api/guest";
import { createGuestSession } from "./guest-session";

/** The one Guest controller of this browser tab (module singleton; state is lost on reload, the cookie is not). */
export const guestSession = createGuestSession(guestApi, { isIdentityLost: isGuestIdentityLost });
