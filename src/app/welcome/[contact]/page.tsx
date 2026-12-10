import { redirect } from "next/navigation";

// The bare personal link starts at step 1.
export default function WelcomeStart({ params }: { params: { contact: string } }) {
  redirect(`/welcome/${params.contact}/1`);
}
