import { GuestActivity } from "@/lib/guest/guest-activity";

/** /learn and the Lesson reader are content pages: opening one is an active-use signal for a Guest (throttled client-side). */
export default function LearnLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <GuestActivity />
      {children}
    </>
  );
}
