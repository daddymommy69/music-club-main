import Link from "next/link";
import SiteHeader from "@/app/_components/SiteHeader";

/**
 * Site-wide 404 (2026-12-05 QA): replaces Next's bare default page, which
 * had no header, no search and no way back. Handles notFound() from any
 * page (a drop, artist or profile that doesn't exist) and any URL that
 * matches no route.
 */
export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="col page gz-up">
        <h1 style={{ fontSize: 19, letterSpacing: "-0.02em", marginBottom: 8 }}>Nothing here</h1>
        <p className="mut" style={{ fontSize: 12.5, lineHeight: 1.6, marginBottom: 20 }}>
          That page doesn&rsquo;t exist, or it moved. Try the search above, or head back to the drops.
        </p>
        <Link href="/" style={{ fontSize: 12, color: "var(--accent)" }}>
          ← Back to Releases
        </Link>
      </main>
    </>
  );
}
