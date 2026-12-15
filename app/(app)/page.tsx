import { redirect } from "next/navigation";

// The app opens on the System (SPEC.md §1, §14). The old Today page lives on at /week.
export default function Home() {
  redirect("/system");
}
