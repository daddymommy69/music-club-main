import { redirect } from "next/navigation";

/**
 * Old standalone "Curator login" page (2026-12-05): login lives on
 * /account now (same email + code flow), so this just forwards there.
 * Kept as a redirect, not deleted, so old links and emails still land
 * somewhere useful.
 */
export default function CuratorsPage() {
  redirect("/account");
}
