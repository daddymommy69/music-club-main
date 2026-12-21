import {
  pgTable,
  pgEnum,
  serial,
  text,
  varchar,
  boolean,
  timestamp,
  integer,
  real,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Club-scoped schema, per the design handoff (claude/design-handoff.md
 * in the project docs). Every table carries club_id (directly, or via
 * drop_id which itself belongs to a club) even though only one club
 * launches — this is an explicit, non-negotiable requirement so the
 * multi-club screens (#/clubs, #/new — intentionally unbuilt for
 * launch) can be added later without a schema rewrite.
 *
 * Two things the README describes but this schema deliberately does
 * NOT store, because they're reproducible: it says its data model
 * "describes what to reproduce, not how to structure the
 * implementation."
 *   - Club.current_drop_num / next_drop_num / subscriber_count /
 *     submission_count / days_until_next — all computed via queries.
 *   - Curator.picks_this_cycle / picks_total — computed via queries.
 *
 * Anonymity rule (enforced at the query layer, not just here):
 * Song.submittedBy must NEVER appear in a public payload. Only
 * Song.curatorCredit is public.
 */

export const cycleEnum = pgEnum("cycle", [
  "weekly",
  "biweekly", // "every two weeks"
  "monthly",
  "every45", // "every 45 days"
  "quarterly",
  "custom",
  "manual", // no scheduled date — UI degrades to "coming when it's ready"
]);

export const clubs = pgTable("clubs", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  joinCode: varchar("join_code", { length: 32 }).notNull().unique(), // e.g. "GOOBERZ-4821"
  cycle: cycleEnum("cycle").notNull().default("every45"),
  // only meaningful when cycle = 'custom'
  cycleCustomDays: integer("cycle_custom_days"),
  // Spotify auto-build (2026-10 decision): a long-lived refresh token for
  // whichever single Spotify account did the one-time /api/spotify/connect
  // authorization — that account is the one that owns every auto-built
  // playlist. Dynamic data (not a static secret like the env vars), so it
  // lives here rather than in an env var. Null means "never connected, or
  // connection needs to be redone" — every call site treats that as a
  // signal to fall back to the manual paste-the-link flow rather than
  // erroring, same as a revoked/expired token (see src/lib/spotify.ts).
  spotifyRefreshToken: text("spotify_refresh_token"),
  // Curator-scheduled auto-start date for the NEXT drop (2026-10-08
  // "drop control" round — see claude/next-build.md): set from the
  // curator tools panel while nothing's currently open; the daily cron
  // (src/app/api/cron/drops) starts a new drop once this passes and
  // clears it. Club-level, not a drops row, because the drop it refers
  // to doesn't exist yet. Null = no auto-open scheduled — starting a
  // drop stays a manual click, same as always.
  nextDropOpensAt: timestamp("next_drop_opens_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const drops = pgTable(
  "drops",
  {
    id: serial("id").primaryKey(),
    clubId: integer("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    num: integer("num").notNull(),
    title: text("title"),
    // Lightweight rename history (2026-10-08 "drop control" round — see
    // claude/next-build.md): who last changed the title and when, shown
    // as a single "renamed by X" line rather than a full edit log, per
    // the founder's own "lightweight... but not necessary" call. Only
    // ever set by the rename endpoint, not by starting/shipping.
    titleUpdatedBy: text("title_updated_by"),
    titleUpdatedAt: timestamp("title_updated_at", { withTimezone: true }),
    // Who started this drop — createdAt below is already "when," this
    // is just "who" for the same short history line. "Auto-open" when
    // the scheduling cron started it instead of a curator click.
    startedBy: text("started_by"),
    // Curator-set target ship date/time (2026-10-08 "drop control"
    // round). The daily cron auto-ships once this passes — same
    // auto-build-then-send logic as a manual Ship click (see
    // src/lib/shipDrop.ts) — once-a-day precision, not exact-minute,
    // per the founder's own explicit "thats fine." Null = no schedule,
    // shipping stays a manual Ship click, same as always.
    scheduledShipAt: timestamp("scheduled_ship_at", { withTimezone: true }),
    // Who actually shipped it — "Auto-ship" when the cron did it
    // instead of a curator clicking Ship. publishedAt itself is still
    // the one true "is this shipped" signal; this is just the "who"
    // for the history line.
    shippedBy: text("shipped_by"),
    // A drop a curator closed off without shipping (2026-10-08 "drop
    // control" round — founder's explicit ask: cancel without losing
    // data, curator-only visibility, reversible). Excluded from
    // getCurrentDrop/getOpenDrop (so a fresh drop can be started) but
    // the row and its songs are kept forever — nothing deletes on
    // cancel. The drop number stays used up either way (the founder's
    // own call): starting the next drop always continues from the true
    // highest num, canceled or not, never reusing one.
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    canceledBy: text("canceled_by"),
    // null while the drop is still being privately built by curators.
    // Setting this is what "shipping" a drop means.
    publishedAt: timestamp("published_at", { withTimezone: true }),
    spotifyUrl: text("spotify_url"),
    appleUrl: text("apple_url"),
    // Set once a curator pastes in the Subscriber Top 10 playlist, after
    // the Top 10 window closes with 10+ unique songs — same manual
    // paste-the-link pattern as spotifyUrl/appleUrl above, just for the
    // separate subscriber-voted playlist rather than the curated one.
    // Null below the 10-song threshold; there's no playlist to build.
    top10SpotifyUrl: text("top10_spotify_url"),
    top10AppleUrl: text("top10_apple_url"),
    // On-demand Listener Pick playlist (2026-10 release-page redesign — see
    // claude/next-build.md). Unlike the curator playlist, this is never
    // auto-built at ship time and never sent out — a curator builds it
    // whenever they want from the drop's Listener Picks, same Spotify
    // account/flow as src/lib/spotifyBuild.ts. Both null until that happens;
    // listenerPlaylistBuiltAt is purely informational ("built 3 days ago"),
    // nothing reads it to decide behavior.
    listenerPlaylistUrl: text("listener_playlist_url"),
    listenerPlaylistBuiltAt: timestamp("listener_playlist_built_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.clubId, table.num)],
);

/**
 * Curator Picks vs. Listener Picks (2026-10 decision — see
 * claude/next-build.md). Every song still belongs to exactly one drop
 * and renders in one tracklist, but who put it there now matters for
 * public attribution: a Curator Pick is credited via curatorCredit
 * (unchanged), a Listener Pick is credited via the real member behind
 * submittedByMemberId below — a deliberate policy change, since
 * submittedBy itself stays private forever (see that column's comment).
 */
export const pickTypeEnum = pgEnum("pick_type", ["curator", "listener"]);

export const songs = pgTable(
  "songs",
  {
    id: serial("id").primaryKey(),
    dropId: integer("drop_id")
      .notNull()
      .references(() => drops.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    artist: text("artist").notNull(),
    // Resolved from the submitted Spotify/Apple link via Odesli, kept
    // around for re-resolving / dedupe.
    sourceUrl: text("source_url"),
    artworkUrl: text("artwork_url"),
    // Set by the Spotify auto-build step (src/lib/spotifyBuild.ts) when
    // shipping finds a confident match for this song on Spotify — null
    // either because auto-build hasn't run yet or because no match was
    // found, and the two cases are deliberately not distinguished here:
    // ship's response already tells the curator which titles came up
    // empty at the moment it happens, and this column only needs to
    // answer "is this song actually in the built playlist."
    spotifyUri: text("spotify_uri"),
    // Who sent it in, as free text. PRIVATE — never returned from a
    // public query. Legacy: every pre-Listener-Pick submission (the old
    // /submit anonymous-name flow, SMS text-in, room quick-add) wrote
    // here; new rows keep writing it too where it still applies, but
    // the real, public-attributable submitter of a Listener Pick is
    // submittedByMemberId below, not this column.
    submittedBy: text("submitted_by"),
    // The curator who championed the track. PUBLIC. Null/empty means
    // a subscriber submission nobody claimed credit for.
    curatorCredit: text("curator_credit"),
    // Same curator as curatorCredit, but a real FK — used for the room's
    // per-curator columns (curatorCredit is just display text and isn't
    // reliable to group/own by). Nullable: a subscriber submission pulled
    // into the drop with no curator attached yet has no owner. Points at
    // `members` (unified account model) — still named/scoped to "curator"
    // since that's what this column means, just not its own table anymore.
    curatorId: integer("curator_id").references(() => members.id, { onDelete: "set null" }),
    // 'curator' (default, every pre-existing row) or 'listener'. Drives
    // which public section (Curator Picks / Listener Picks) a song shows
    // under on the release page — see DropDetail.tsx.
    pickType: pickTypeEnum("pick_type").notNull().default("curator"),
    // The real, public-attributable member behind a Listener Pick — set
    // only when pickType = 'listener'. A curator can ALSO have their own
    // personal Listener Pick on the same drop (a different row from any
    // Curator Pick they own via curatorId) — the founder was explicit
    // these are different roles/rows, never merged into one.
    submittedByMemberId: integer("submitted_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    // Display order within the drop's tracklist.
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // "One Listener Pick per member per drop" — a real partial unique
    // index (only applies to pickType = 'listener' rows) rather than a
    // table-wide constraint, since a curator's own curatorId-owned
    // Curator Picks are unrelated rows that must NOT be limited to one.
    uniqueIndex("songs_one_listener_pick_per_drop")
      .on(table.dropId, table.submittedByMemberId)
      .where(sql`${table.pickType} = 'listener'`),
  ]
);

export const submissions = pgTable("submissions", {
  id: serial("id").primaryKey(),
  clubId: integer("club_id")
    .notNull()
    .references(() => clubs.id, { onDelete: "cascade" }),
  // Plain int per the README's literal field list, not a hard FK —
  // a submission targets "whatever drop is currently open," which
  // may not have a drops row yet when the cycle starts.
  dropNum: integer("drop_num").notNull(),
  link: text("link").notNull(),
  title: text("title"),
  artist: text("artist"),
  artworkUrl: text("artwork_url"),
  submittedBy: text("submitted_by"),
  submittedAt: timestamp("submitted_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // Set when a curator quick-adds this submission into their picks
  // (#/overview) — lets the pile show "already picked" instead of a
  // curator accidentally double-adding the same song.
  pulledAt: timestamp("pulled_at", { withTimezone: true }),
});

/**
 * Unified account model (2026-10 decision — see claude/next-build.md).
 * Curators and subscribers used to be two entirely separate tables with
 * no cross-table dedupe, which meant the same phone/email could quietly
 * exist as both a curator row and a subscriber row. They're now one
 * account type — "member" — distinguished by isCurator rather than by
 * which table a row lives in. Everyone signs up the same lightweight
 * way (name + phone/email, no password); isCurator is granted by an
 * admin (see isAdmin below), not self-served.
 *
 * Replaces the old `curators` and `subscribers` tables. See
 * `scripts/migrate-to-members.sql` for the one-time data migration this
 * requires on an existing database — this is NOT a fresh-install-only
 * change, there's real subscriber/curator data to carry over.
 */
export const members = pgTable(
  "members",
  {
    id: serial("id").primaryKey(),
    clubId: integer("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    name: text("name"),
    phone: varchar("phone", { length: 20 }), // E.164 format, e.g. +15551234567
    email: text("email"),
    // Normalized dedupe keys (src/lib/normalize.ts) — last-10-digits /
    // lowercased-trimmed. phone/email above keep whatever was typed, for
    // actually sending login codes/texts; these carry the real
    // uniqueness constraint so two concurrent signups (or a signup
    // racing a curator-grant) can't create duplicate members. Nullable +
    // unique is fine: Postgres doesn't treat NULLs as equal, so multiple
    // email-only members don't collide on a null phoneKey.
    phoneKey: varchar("phone_key", { length: 10 }),
    emailKey: text("email_key"),
    // The role flag replacing "which table is this row in." Granted
    // manually by an admin (there's no self-serve join-code path to
    // curator status anymore) — see isAdmin below.
    //
    // 2026-11-03 "scoped curator terms" round (see claude/next-build.md
    // and the Admin Tools page): this is now a CACHE, not the source of
    // truth — true exactly while `curatorAssignments` has at least one
    // active row for this member (see src/lib/curatorAssignments.ts,
    // which is the only thing that writes it going forward). Kept as a
    // real column rather than a computed join because every existing
    // read site (session, nav, /curator gate, picks) already checks
    // this one boolean and none of them need to change. The one
    // standing exception is ensureFounderAccess below, which still
    // flips this directly with no assignment row behind it — the
    // founder's own access was never meant to expire.
    isCurator: boolean("is_curator").notNull().default(false),
    // Ever been a curator, even if not right now (2026-11-03, same
    // round) — never cleared once set, purely cosmetic (the Admin Tools
    // roster uses it to color a former curator differently than a
    // listener who's never curated at all). Set alongside isCurator the
    // one time isCurator first flips true for this member; untouched by
    // every later grant/revoke.
    everCurator: boolean("ever_curator").notNull().default(false),
    // Who can grant isCurator. Founder-only for now (no admin UI yet,
    // flipped directly in the data) — jacobfogelhut@gmail.com is the
    // sole admin as of this column's introduction.
    isAdmin: boolean("is_admin").notNull().default(false),
    wantsText: boolean("wants_text").notNull().default(false),
    wantsEmail: boolean("wants_email").notNull().default(false),
    smsConsent: boolean("sms_consent").notNull().default(false),
    smsOptInAt: timestamp("sms_opt_in_at", { withTimezone: true }),
    optedOut: boolean("opted_out").notNull().default(false),
    // Public profile URL key (/u/[slug], 2026-10-19 — founder's own
    // ask: every member, curator or not, gets a clickable profile,
    // keyed by a stable id rather than their display name since two
    // members could share a name the way artist pages already allow
    // for artists). Auto-generated from the member's name at signup
    // (src/lib/members.ts's generateUniqueMemberSlug) so every member
    // has a working page immediately with no setup — editable later
    // from Account settings. Globally unique (not club-scoped) since
    // the URL itself carries no club segment.
    slug: varchar("slug", { length: 60 }).unique(),
    // Unguessable per-member token for the magic-link straight into the
    // unified account page — every release text/email link uses this so
    // clicking it lands you already signed in, no code needed. Typing
    // your email on the site directly still works via the emailed-code
    // login instead (see src/lib/memberSession.ts). Generated once and
    // reused for the member's lifetime; see src/lib/memberToken.ts.
    memberToken: varchar("member_token", { length: 48 }).unique(),
    // Short free-text profile blurb (2026-10 "next build" decision — see
    // claude/next-build.md). Shown on /account; nullable since most
    // existing members have never had a chance to write one.
    bio: text("bio"),
    // A visitor's OWN Spotify connection (2026-10-08 "drop control +
    // playback" round — see claude/next-build.md) — entirely separate
    // from clubs.spotifyRefreshToken above, which is the one account
    // that auto-builds playlists. This is per-member, opt-in, and only
    // ever used for full-track playback in the visitor's own browser
    // (src/lib/visitorSpotify.ts) — never for anything server-side like
    // playlist building. Null means not connected; every caller falls
    // back to the 30-second preview embed, same "never throw, just
    // degrade" spirit as the club-level token.
    spotifyRefreshToken: text("spotify_refresh_token"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique().on(table.clubId, table.phoneKey),
    unique().on(table.clubId, table.emailKey),
  ],
);

/**
 * An admin-typed email, pre-authorized for curator status before that
 * person has ever signed up (2026-10-09 — see claude/next-build.md:
 * the founder's own ask, "i type an email and when they sign up they
 * are a curator," so he isn't stuck hardcoding people). Consumed
 * automatically the moment a member row is created for a matching
 * email (see members.ts's findOrCreateMember) — this table only ever
 * holds emails that HAVEN'T signed up yet; the moment they do, the row
 * here is deleted and `members.isCurator` is set instead. If the email
 * already belongs to an existing member when an admin adds it, nothing
 * goes here at all — the existing grant-by-email path just promotes
 * them immediately, same as before this table existed.
 */
/**
 * How long a curator assignment runs before it reverts on its own
 * (2026-11-03 "scoped curator terms" round — founder's own ask: "add
 * curators for a certain amount of drops... then go back to listeners,
 * but grant them curation status for other drops as well," see
 * claude/next-build.md). Replaces granting `members.isCurator` forever
 * with granting it for a defined stretch — see
 * src/lib/curatorAssignments.ts, the only code that writes this table.
 *
 *   - "count": the next N drops to ship, starting now — just a plain
 *     countdown (`remainingCount` below), decremented by one on every
 *     ship while this assignment is active, ending at 0. Deliberately
 *     NOT pre-computed as specific drop numbers (unlike "drops" below):
 *     the whole point is "whatever ships next, N times," so it has to
 *     stay correct even if a drop in between gets canceled/skipped.
 *   - "date": runs until a calendar date. Checked after every ship
 *     (src/lib/shipDrop.ts) and on a sweep that piggybacks on the
 *     existing daily cron (src/app/api/cron/drops) — either way, if a
 *     drop is open when the date passes, it waits for that drop to
 *     finish rather than cutting someone off mid-drop (founder's own
 *     call, "i like extend until drop is done").
 *   - "drops": specific drop numbers the admin typed in by hand, not
 *     necessarily consecutive — can include a number that doesn't
 *     exist yet (founder confirmed: assigning ahead of a drop being
 *     created is fine). Each one is its own
 *     curatorAssignmentDropNums row.
 *   - "unlimited": no auto-revert at all — the old permanent on/off
 *     toggle this whole table replaces, kept as one more option
 *     alongside the time-boxed ones rather than a separate system.
 *
 * Every mode can still be ended early by hand (Admin Tools' "End now").
 */
export const curatorAssignmentModeEnum = pgEnum("curator_assignment_mode", [
  "count",
  "date",
  "drops",
  "unlimited",
]);

/**
 * An admin-typed email, pre-authorized for curator status before that
 * person has ever signed up (2026-10-09 — see claude/next-build.md:
 * the founder's own ask, "i type an email and when they sign up they
 * are a curator," so he isn't stuck hardcoding people). Consumed
 * automatically the moment a member row is created for a matching
 * email (see members.ts's findOrCreateMember) — this table only ever
 * holds emails that HAVEN'T signed up yet; the moment they do, the row
 * here is deleted and a real curatorAssignments row is created for the
 * new member instead. If the email already belongs to an existing
 * member when an admin adds it, nothing goes here at all — the
 * existing grant-by-email path just promotes them immediately, same as
 * before this table existed.
 *
 * mode/remainingCount/endDate (2026-11-03 "scoped curator terms"
 * round, same follow-up as curatorAssignments below — founder's own
 * report: Admin Tools refused a drop-count/date/specific-drops grant
 * for someone who hadn't signed up yet, "i want to be able to grant
 * this person curatorship for this amount and it wont let me") carry
 * the SAME grant a signed-up member would get, applied the moment this
 * invite is consumed — see members.ts's findOrCreateMember, which
 * reads these back and calls grantCuratorAssignment with them instead
 * of always hardcoding "unlimited" the way it used to. "drops" mode's
 * actual numbers live in pendingCuratorDropNums below, same split as
 * curatorAssignments/curatorAssignmentDropNums.
 */
export const pendingCurators = pgTable(
  "pending_curators",
  {
    id: serial("id").primaryKey(),
    clubId: integer("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    emailKey: text("email_key").notNull(),
    // The admin who added this invite, for display only — no FK, same
    // free-text "who did this" spirit as drops.titleUpdatedBy/startedBy.
    invitedBy: text("invited_by"),
    mode: curatorAssignmentModeEnum("mode").notNull().default("unlimited"),
    remainingCount: integer("remaining_count"),
    endDate: timestamp("end_date", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.clubId, table.emailKey)],
);

/** mode = "drops" only — see pendingCurators' own comment. Mirrors
 * curatorAssignmentDropNums exactly, just for an invite that hasn't
 * been consumed into a real assignment yet. */
export const pendingCuratorDropNums = pgTable("pending_curator_drop_nums", {
  id: serial("id").primaryKey(),
  pendingCuratorId: integer("pending_curator_id")
    .notNull()
    .references(() => pendingCurators.id, { onDelete: "cascade" }),
  dropNum: integer("drop_num").notNull(),
});

/**
 * One row per curator grant (2026-11-03, same round as the mode enum
 * above) — a member can have more than one across their lifetime (the
 * founder's own ask: re-grant for a different stretch of drops later,
 * with the earlier one still showing in their history), and in theory
 * more than one active at once, though Admin Tools never creates that
 * on its own. `members.isCurator` is kept true for exactly as long as
 * a member has ≥1 row here with `active` true — see
 * src/lib/curatorAssignments.ts for every read/write.
 */
export const curatorAssignments = pgTable("curator_assignments", {
  id: serial("id").primaryKey(),
  clubId: integer("club_id")
    .notNull()
    .references(() => clubs.id, { onDelete: "cascade" }),
  memberId: integer("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  mode: curatorAssignmentModeEnum("mode").notNull(),
  // mode = "count" only — how many more ships are left on this grant.
  // Decremented once per ship (any drop, not just ones this curator
  // touched — "the next N drops" counts calendar/ship events, not
  // participation) until it hits 0, same moment the drop that brought
  // it to 0 finishes shipping.
  remainingCount: integer("remaining_count"),
  // mode = "date" only.
  endDate: timestamp("end_date", { withTimezone: true }),
  // Free-text "who did this," same spirit as pendingCurators.invitedBy
  // and drops.startedBy — no FK, display only.
  grantedBy: text("granted_by"),
  active: boolean("active").notNull().default(true),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  // "drops_complete" | "date_passed" | "manual" — display only, not an
  // enum: this is purely for the roster's own history line and never
  // branched on in code, same free-text spirit as grantedBy above.
  endedReason: text("ended_reason"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The specific drop numbers a "drops"-mode assignment covers
 * (2026-11-03, same round) — one row per number the admin typed in, not
 * necessarily consecutive. No FK to `drops.num` on purpose — the
 * founder confirmed an assignment can point at a drop that doesn't
 * exist yet, so this has to be able to hold a number before that row
 * does. `consumedAt` is set the moment the matching drop number ships
 * (src/lib/curatorAssignments.ts's onDropShipped) — once every row for
 * an assignment is consumed, the assignment itself ends. Not used by
 * any other mode — "count" is a plain countdown (see remainingCount
 * above), with no numbers of its own to track.
 */
export const curatorAssignmentDropNums = pgTable("curator_assignment_drop_nums", {
  id: serial("id").primaryKey(),
  assignmentId: integer("assignment_id")
    .notNull()
    .references(() => curatorAssignments.id, { onDelete: "cascade" }),
  dropNum: integer("drop_num").notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
});

export type CuratorAssignment = typeof curatorAssignments.$inferSelect;
export type NewCuratorAssignment = typeof curatorAssignments.$inferInsert;
export type CuratorAssignmentDropNum = typeof curatorAssignmentDropNums.$inferSelect;

/**
 * One-time six-digit codes for the unified email-code login (replaces
 * the old curator-only phone/email code — every member logs in this
 * way now, not just curators). Not part of the README's literal data
 * model — that model doesn't cover auth at all — but needed to actually
 * implement it.
 */
export const loginCodes = pgTable("login_codes", {
  id: serial("id").primaryKey(),
  memberId: integer("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  code: varchar("code", { length: 6 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  // Wrong-guess counter for THIS code specifically (2026-10-08 audit fix
  // — see claude/next-build.md). Before this column existed, a code's
  // only real protection was its 10-minute expiry — nothing stopped
  // unlimited guesses against the 6-digit space within that window,
  // which matters more than it sounds for a code that can log in as a
  // curator/admin. src/lib/members.ts's verifyLoginCode locks a code out
  // (independent of expiry) once this crosses LOCK_AFTER_ATTEMPTS.
  failedAttempts: integer("failed_attempts").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * 2026-10-16 "feed of posts" redesign — founder's own ask, after the
 * original one-row-per-curator model (upserted forever, see git
 * history) didn't actually feel like "saving" anything: every row here
 * used to be the one editable draft a curator kept rewriting. No more
 * unique(dropId, curatorId) — a curator can post as many of these as
 * they want now, each one its own standalone, individually timestamped
 * entry, editable/deletable only by whoever wrote it (checked by
 * curatorId match at the query layer in src/lib/notes.ts, not just by
 * what the UI exposes). createdAt is the post's own fixed moment;
 * updatedAt moves on edit — the UI treats a gap between the two as
 * "edited."
 */
export const curatorNotes = pgTable("curator_notes", {
  id: serial("id").primaryKey(),
  dropId: integer("drop_id")
    .notNull()
    .references(() => drops.id, { onDelete: "cascade" }),
  curatorId: integer("curator_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  text: text("text").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Subscriber Top 10 (design-handoff.md doesn't cover this — it's the old
 * plan.md Phase 3, confirmed still wanted, built after design-handoff's
 * nine screens). One row per subscriber's single pick for a drop's Top
 * 10 window: the window opens automatically 12 hours after that drop
 * ships and stays open for 7 days (src/lib/top10.ts), no curator action
 * needed to open or close it. The unique constraint below is what makes
 * "first submission locks in, no changes after" actually true — a
 * second attempt hits the constraint rather than needing an app-level
 * check that could race.
 *
 * No separate clubId column, same as curatorNotes above — clubId is
 * always reachable through dropId's FK, so a direct column would just
 * be a second copy of the same fact.
 */
export const top10Entries = pgTable(
  "top10_entries",
  {
    id: serial("id").primaryKey(),
    dropId: integer("drop_id")
      .notNull()
      .references(() => drops.id, { onDelete: "cascade" }),
    subscriberId: integer("subscriber_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    link: text("link").notNull(),
    // Resolved via Odesli, same best-effort pattern as submissions/songs.
    // Cross-platform duplicate votes (a Spotify link and an Apple Music
    // link for the same song) are only recognized as the same song when
    // both sides have these populated (src/lib/top10.ts's tallyTop10).
    title: text("title"),
    artist: text("artist"),
    artworkUrl: text("artwork_url"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.dropId, table.subscriberId)],
);

export const comments = pgTable("comments", {
  id: serial("id").primaryKey(),
  clubId: integer("club_id")
    .notNull()
    .references(() => clubs.id, { onDelete: "cascade" }),
  dropNum: integer("drop_num").notNull(),
  curatorId: integer("curator_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Song likes (2026-10 decision — see claude/next-build.md): any member
 * can like an individual song on any drop, past or current. Public —
 * the like count shows on the song, not just a private favorites list.
 * One like per member per song, enforced the same way top10Entries
 * enforces "one pick" — a real unique constraint, not just an app-level
 * check, so a double-click/retried request can't double-count.
 */
export const songLikes = pgTable(
  "song_likes",
  {
    id: serial("id").primaryKey(),
    songId: integer("song_id")
      .notNull()
      .references(() => songs.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.songId, table.memberId)],
);

/**
 * Whole-drop likes (2026-10 release-page redesign — see
 * claude/next-build.md). Separate from songLikes above: this is "I liked
 * this drop overall," shown as a count on the drop's controls row, not
 * tied to any one song. Same one-per-member-per-drop unique-constraint
 * pattern as songLikes/dropRatings.
 */
export const dropLikes = pgTable(
  "drop_likes",
  {
    id: serial("id").primaryKey(),
    dropId: integer("drop_id")
      .notNull()
      .references(() => drops.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.dropId, table.memberId)],
);

/**
 * Whole-drop saves (2026-10 release-page redesign — see
 * claude/next-build.md). "Save" on the drop's controls row — a private
 * bookmark onto the member's own /account (distinct from the public
 * dropLikes count above, and distinct from the "+Spotify" link-out, which
 * doesn't touch this table at all since there's no visitor-side Spotify
 * OAuth to actually save into their library).
 */
export const dropSaves = pgTable(
  "drop_saves",
  {
    id: serial("id").primaryKey(),
    dropId: integer("drop_id")
      .notNull()
      .references(() => drops.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.dropId, table.memberId)],
);

/**
 * A member's 1-5 rating for a drop (2026-10 "next build" decision — see
 * claude/next-build.md). One per member per drop, upsertable — the
 * unique constraint is what makes "set my rating" a plain insert-or-
 * update rather than needing an app-level race guard. 1-5 is enforced
 * at the application layer (src/lib/ratings.ts); no DB CHECK constraint
 * since every other range-like rule in this app (e.g. pick counts) is
 * app-layer only and this matches that convention.
 */
export const dropRatings = pgTable(
  "drop_ratings",
  {
    id: serial("id").primaryKey(),
    dropId: integer("drop_id")
      .notNull()
      .references(() => drops.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.dropId, table.memberId)],
);

/**
 * A member's showcased "favorite drops" (2026-10 "next build" decision
 * — see claude/next-build.md), up to 5, ordered by `position`. Replace-
 * all-on-save (src/lib/favorites.ts deletes the member's existing rows
 * and inserts the new ordered set in one transaction) is simpler than
 * diffing a reorder, and this table is tiny per member so the cost is
 * negligible. Two unique constraints: one slot used once per member
 * (position), and one drop shown once per member (dropId) — a member
 * can't list the same drop twice at two positions.
 */
export const memberFavorites = pgTable(
  "member_favorites",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    dropId: integer("drop_id")
      .notNull()
      .references(() => drops.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique().on(table.memberId, table.position),
    unique().on(table.memberId, table.dropId),
  ],
);

/**
 * A member's 1-5 rating for a single song (2026-10-07 "Browse" round —
 * see claude/next-build.md). Same upsertable one-per-member-per-row
 * shape as dropRatings above, just scoped to a song instead of a whole
 * drop — the founder wants a song's own rating to show "everywhere"
 * (track rows, Browse), not just the whole-drop rating.
 */
export const songRatings = pgTable(
  "song_ratings",
  {
    id: serial("id").primaryKey(),
    songId: integer("song_id")
      .notNull()
      .references(() => songs.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.songId, table.memberId)],
);

/**
 * Best-effort cache of "this free-text artist name -> this real Spotify
 * artist" (2026-10-07 "Browse" round — see claude/next-build.md).
 * Deliberately NOT club-scoped, unlike almost everything else in this
 * file (see this file's own header comment on that being normally
 * non-negotiable): a real-world artist is the same artist regardless of
 * which club's songs reference them, so caching by name alone is
 * correct and lets a future second club reuse the same lookup instead
 * of re-querying Spotify for an identical name. Best-effort / no
 * override tooling yet (founder's own call, 2026-10-07): if a free-text
 * name happens to collide with a different real-world artist of the
 * same name, this just caches whichever one Spotify's search ranks
 * first — fixable later by deleting the row to force a re-fetch, not
 * by any UI yet.
 */
/**
 * Best-effort cache of "this exact artwork URL -> how much of it is a
 * solid-color border baked into the file itself, not real artwork"
 * (2026-10-25 round — see claude/next-build.md: the founder noticed one
 * drop's cover-art collage read as way more generously matted than
 * another's, and it turned out that was never a CSS difference — some
 * source image files just already had their own padding baked in,
 * others were full-bleed). Keyed by URL, not songId, same reasoning as
 * artistSpotifyCache above: the same exact image (e.g. two songs
 * sharing one single's artwork) only ever needs detecting once, and an
 * artwork URL never changes meaning once set. trimPct is a 0-to-~0.32
 * fraction of the image's own width/height that's border on every
 * edge — src/lib/artworkTrim.ts is the only place that reads/writes
 * this table. No TTL, no override UI yet, same as artistSpotifyCache
 * (fixable later by deleting the row to force a re-detect).
 */
export const artworkTrimCache = pgTable("artwork_trim_cache", {
  id: serial("id").primaryKey(),
  url: text("url").notNull().unique(),
  trimPct: real("trim_pct").notNull(),
  computedAt: timestamp("computed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const artistSpotifyCache = pgTable("artist_spotify_cache", {
  id: serial("id").primaryKey(),
  // Trimmed + lowercased (src/lib/normalize.ts's normalizeArtistName) —
  // the same free-text matching key used everywhere else an artist is
  // grouped, since songs.artist has no real FK/entity behind it.
  normalizedName: text("normalized_name").notNull().unique(),
  spotifyArtistId: text("spotify_artist_id"),
  photoUrl: text("photo_url"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Admin's own in-progress draft of site copy (2026-10-19 — founder's
 * own ask: "i want to be able to change the copy and it save here, so
 * that i can play around with the copy" before committing to a
 * download). One row per club, the whole draft stored as a single JSON
 * blob — deliberately NOT read anywhere the live site renders; only
 * /admin/copy and its one API route touch this table, so there's no
 * live-write risk here at all. Downloading from that page still
 * generates the real src/lib/copy.ts file to upload by hand, same as
 * always — this table only ever saves what's mid-edit.
 */
export const copyDrafts = pgTable("copy_drafts", {
  id: serial("id").primaryKey(),
  clubId: integer("club_id")
    .notNull()
    .references(() => clubs.id, { onDelete: "cascade" })
    .unique(),
  // JSON.stringify of a Partial<Record<SiteCopyKey, string>> — plain
  // text rather than jsonb since nothing ever queries into it, only
  // reads/writes the whole blob.
  data: text("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export type CopyDraft = typeof copyDrafts.$inferSelect;
export type NewCopyDraft = typeof copyDrafts.$inferInsert;

export type Club = typeof clubs.$inferSelect;
export type NewClub = typeof clubs.$inferInsert;
export type Drop = typeof drops.$inferSelect;
export type NewDrop = typeof drops.$inferInsert;
export type Song = typeof songs.$inferSelect;
export type NewSong = typeof songs.$inferInsert;
export type Submission = typeof submissions.$inferSelect;
export type NewSubmission = typeof submissions.$inferInsert;
export type Member = typeof members.$inferSelect;
export type NewMember = typeof members.$inferInsert;
export type LoginCode = typeof loginCodes.$inferSelect;
export type NewLoginCode = typeof loginCodes.$inferInsert;
export type CuratorNote = typeof curatorNotes.$inferSelect;
export type NewCuratorNote = typeof curatorNotes.$inferInsert;

/**
 * Per-song blurbs (2026-10-16 — founder's own ask: "add an area in the
 * curator area where we can write a blurb about each song... anyone
 * can write about each song"). Exact same shape/pattern as
 * curatorNotes above, just keyed by songId instead of dropId — one row
 * per curator per song, so "more than one blurb per song" falls out
 * naturally (each curator keeps their own; nothing stops two curators
 * from each writing one for the same song). Shown publicly under each
 * track on the drop page (src/lib/archive.ts, DropDetail.tsx) and the
 * writer's name attributed via RoleName, same as curatorNotes always
 * has been. Written from the new curator-tools "Drop details" card
 * (CuratorToolsPanel.tsx's NotesCard) — src/app/api/overview/song-note.
 */
/** Same "feed of posts" redesign as curatorNotes above (2026-10-16) —
 * no more unique(songId, curatorId), createdAt added alongside the
 * existing updatedAt. See curatorNotes's own comment for the full
 * rationale; this table is otherwise unchanged. */
export const songNotes = pgTable("song_notes", {
  id: serial("id").primaryKey(),
  songId: integer("song_id")
    .notNull()
    .references(() => songs.id, { onDelete: "cascade" }),
  curatorId: integer("curator_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  text: text("text").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type SongNote = typeof songNotes.$inferSelect;
export type NewSongNote = typeof songNotes.$inferInsert;
export type Comment = typeof comments.$inferSelect;
export type NewComment = typeof comments.$inferInsert;
export type Top10Entry = typeof top10Entries.$inferSelect;
export type NewTop10Entry = typeof top10Entries.$inferInsert;
export type SongLike = typeof songLikes.$inferSelect;
export type NewSongLike = typeof songLikes.$inferInsert;
export type DropLike = typeof dropLikes.$inferSelect;
export type NewDropLike = typeof dropLikes.$inferInsert;
export type DropSave = typeof dropSaves.$inferSelect;
export type NewDropSave = typeof dropSaves.$inferInsert;
export type DropRating = typeof dropRatings.$inferSelect;
export type NewDropRating = typeof dropRatings.$inferInsert;
export type MemberFavorite = typeof memberFavorites.$inferSelect;
export type NewMemberFavorite = typeof memberFavorites.$inferInsert;
export type SongRating = typeof songRatings.$inferSelect;
export type NewSongRating = typeof songRatings.$inferInsert;
export type ArtistSpotifyCache = typeof artistSpotifyCache.$inferSelect;
export type NewArtistSpotifyCache = typeof artistSpotifyCache.$inferInsert;
export type ArtworkTrimCacheRow = typeof artworkTrimCache.$inferSelect;
export type NewArtworkTrimCacheRow = typeof artworkTrimCache.$inferInsert;

/** Public-safe song shape — never includes submittedBy. */
export type PublicSong = Omit<Song, "submittedBy">;

/* ---------- Song swap (2026-12-21) ----------
 * A prompt-and-playlist game beside the drops: each round has one
 * prompt, every player adds one song, the songs become a playlist,
 * everyone picks up to 3 favorites (never their own), then a reveal
 * shows who added what, the points and the comments. All of it lives
 * in src/lib/swap.ts; the phase of a round is worked out from its
 * three dates, never stored. Anonymity rule, same spirit as
 * songs.submittedBy: swap_entries.member_id must not reach a public
 * payload until the round's results are out (closesAt has passed). */

/** The prompt bank Jacob rates in Admin → Song swap. Only "love"
 * prompts are drawn for new rounds. */
export const swapPromptStatusEnum = pgEnum("swap_prompt_status", ["love", "maybe", "pass"]);

export const swapPrompts = pgTable(
  "swap_prompts",
  {
    id: serial("id").primaryKey(),
    clubId: integer("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    kind: varchar("kind", { length: 20 }),
    status: swapPromptStatusEnum("status").notNull().default("love"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.clubId, table.text)]
);

export const swapRounds = pgTable(
  "swap_rounds",
  {
    id: serial("id").primaryKey(),
    clubId: integer("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    /** Round number shown to players. Test rounds get their own
     * numbering (negative: -1, -2…) so the real ones start at 1. */
    num: integer("num").notNull(),
    prompt: text("prompt").notNull(),
    isTest: boolean("is_test").notNull().default(false),
    /** Submissions open → voting opens → results (the reveal). */
    opensAt: timestamp("opens_at", { withTimezone: true }).notNull(),
    votingAt: timestamp("voting_at", { withTimezone: true }).notNull(),
    closesAt: timestamp("closes_at", { withTimezone: true }).notNull(),
    spotifyUrl: text("spotify_url"),
    playlistBuiltAt: timestamp("playlist_built_at", { withTimezone: true }),
    openNotifiedAt: timestamp("open_notified_at", { withTimezone: true }),
    votingNotifiedAt: timestamp("voting_notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.clubId, table.num)]
);

export const swapEntries = pgTable(
  "swap_entries",
  {
    id: serial("id").primaryKey(),
    roundId: integer("round_id")
      .notNull()
      .references(() => swapRounds.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    artist: text("artist").notNull(),
    /** What the player pasted or picked (Spotify, Apple Music, YouTube…). */
    link: text("link"),
    spotifyUri: text("spotify_uri"),
    artworkUrl: text("artwork_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.roundId, table.memberId)]
);

/** One row = one point. Up to 3 per voter per round (checked in
 * src/lib/swap.ts), never on their own entry. */
export const swapVotes = pgTable(
  "swap_votes",
  {
    id: serial("id").primaryKey(),
    roundId: integer("round_id")
      .notNull()
      .references(() => swapRounds.id, { onDelete: "cascade" }),
    entryId: integer("entry_id")
      .notNull()
      .references(() => swapEntries.id, { onDelete: "cascade" }),
    voterId: integer("voter_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.entryId, table.voterId)]
);

/** Written while voting, shown with names at the reveal. One per
 * member per song (editing replaces it). */
export const swapComments = pgTable(
  "swap_comments",
  {
    id: serial("id").primaryKey(),
    roundId: integer("round_id")
      .notNull()
      .references(() => swapRounds.id, { onDelete: "cascade" }),
    entryId: integer("entry_id")
      .notNull()
      .references(() => swapEntries.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.entryId, table.memberId)]
);

/** Players Jacob removed from song swap. They keep their club account;
 * they just can't add songs, vote or comment. */
export const swapBlocked = pgTable("swap_blocked", {
  memberId: integer("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  clubId: integer("club_id")
    .notNull()
    .references(() => clubs.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type SwapPrompt = typeof swapPrompts.$inferSelect;
export type SwapRound = typeof swapRounds.$inferSelect;
export type SwapEntry = typeof swapEntries.$inferSelect;
