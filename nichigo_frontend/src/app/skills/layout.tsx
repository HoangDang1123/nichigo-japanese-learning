import { GuestActivity } from "@/lib/guest/guest-activity";

/** Every /skills/* screen is a content page: opening one is an active-use signal for a Guest (throttled client-side). */
export default function SkillsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <GuestActivity />
      {children}
    </>
  );
}
