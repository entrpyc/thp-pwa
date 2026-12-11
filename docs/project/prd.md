# Teaching Hub — PRD

| Platform     | Progressive Web App — delivered on the web and listed in the Apple App Store and Google Play |
| :----------- | :-------------------------------------------------------------------------------------------- |
| Target Users | 100 members at launch → 1,000+                                                               |
| Scope        | Full scope — everything the product is meant to be                                           |

## 1. Executive summary

Teaching Hub is a private, member-exclusive platform for a teaching ministry group. It consolidates what is currently scattered across recordings, chat threads and personal notebooks into one place: audio teachings, transcripts, AI-generated summaries and video, interactive mind maps, scripture references, personal study tools and community engagement — all behind a single login.

The product solves a specific problem. A weekly teaching is heard once and then largely lost. Members who miss a session fall out of the thread of a series and have no route back in. Insight that surfaces during a teaching has nowhere to live. Teaching Hub attacks all three: every recording becomes a durable, searchable, cross-referenced artefact; members annotate teachings at the exact moment that matters to them; and members who have fallen behind are diagnosed and routed back to the specific teachings they missed.

The platform is simultaneously an internal content studio. Admins process raw recordings into a consistent sound profile, review AI-generated summaries and metadata before anything publishes, produce short-form video from the teaching library, and distribute externally — teaching series as podcasts on Spotify, video reels to social platforms — without leaving the app.

It is built as a Progressive Web App on a single codebase, reachable from any browser and also listed as an installable app in the Apple App Store and Google Play, so members find it where they already look for apps. It serves roughly 100 members at launch, with all content behind authentication and a weekly content cadence.

## 2. Product overview

| Product name          | Teaching Hub (working title)                                                                                                                              |
| :-------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product type          | Progressive Web App, distributed via web and app stores                                                                                                   |
| Target audience       | Private ministry group members — 100 at launch, scaling to 1,000+                                                                                        |
| Access model          | Open registration or admin invitation, login required, all content member-exclusive; every role above Member is admin-assigned                             |
| Content cadence       | Weekly teaching upload, plus back-catalogue processing                                                                                                    |
| External distribution | Spotify (teaching series as podcasts); Instagram, TikTok and LinkedIn (video reels)                                                                       |
| Core purpose          | A single hub where every teaching becomes durable, searchable and interconnected — and where members engage with it all week rather than hearing it once |

## 3. Features

### 🔨 3.1 Accounts & access

*Everything in the product sits behind this. The group is private by design: there is no public surface, and nothing is readable without an account. Getting an account is the one thing that is open — a person can register themselves, or be invited — but what an account is **allowed to do** is not: everyone starts as a Member, and every role above that is assigned by an admin.*

| Role        | Description                                                 | Permissions                                                                                                                                                                                                                                                                                                                                   |
| :---------- | :---------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin       | Owner and designated group members who control the platform | Everything a Contributor can do, plus: manage users and roles, review and publish AI summaries and metadata, moderate and pin timestamp notes, author and attach questionnaires, curate Flow Tracker question banks, configure audio processing settings, publish to external platforms, broadcast announcements, close or remove SOS signals |
| Contributor | Trusted members who help produce content                    | Upload recordings, manage series and series artwork, correct transcripts, generate AI videos, generate and edit AI summary drafts, generate and curate recording mind maps                                                                                                                                                                    |
| Member      | Authenticated group members                                 | Stream and download recordings, view published videos and summaries, generate personal mind maps, write timestamp notes, complete questionnaires, use the Flow Tracker, manage Highlights, raise and respond to SOS signals, search the library                                                                                               |

**Functional requirements**

- ✅ **3.1.1** Every user has an individual account identified by email address, with password authentication.
- ✅ **3.1.2** All content in the product requires an authenticated session. There is no anonymous or public view of any recording, video, summary, note or mind map — with the single exception of an explicitly shared mind map link (3.8.13).
- ✅ **3.1.3** An admin can invite a new member directly. The admin enters an email address and assigns a role; the invitee receives an invitation and sets their own password to activate the account. This is how somebody arrives already holding a role above Member, and how an admin brings in a person who would not otherwise find the product — it is one of the two routes to an account, alongside 3.1.15.
- ✅ **3.1.4** Invitations expire seven days after they are issued, and can be revoked or re-sent by an admin before they are accepted. Re-sending issues a fresh link and restarts the seven days rather than extending the original, so a forgotten invitation cannot be quietly kept alive.
- ✅ **3.1.5** An admin can change any user's role at any time. Permissions are enforced server-side on every request, never only in the interface.
- ✅ **3.1.6** A user can reset a forgotten password through an email-based flow without admin involvement. A reset link is valid for one hour and can be used once, and a second request inside a minute sends no second message. The response to a reset request is identical whether or not the address has an account, so the flow never discloses who is a member.
- ✅ **3.1.7** An admin can deactivate an account, and can reactivate it again later. Deactivation ends that account's sessions and cancels its outstanding reset links immediately rather than at their next expiry, so access stops at the moment the admin presses it. A deactivated account cannot sign in, but its authored content is retained.
- 📝 **3.1.8** A member can permanently delete their own account from within the app, without contacting an admin (5.2.6).
- 📝 **3.1.9** When an account is deleted, that user's private content is deleted with it: private notes (3.12.3), personal mind maps (3.8.5), questionnaire responses (3.13.8), Flow Tracker sessions (3.14.8) and Highlights (3.15).
- 📝 **3.1.10** Public content authored by a deleted account — public timestamp notes and their replies (3.12) — is retained and re-attributed to a removed-member placeholder, so existing threads stay coherent.
- ✅ **3.1.11** At least one Admin account must exist at all times. The system prevents removal or demotion of the last remaining admin.
- 🔨 **3.1.12** A user has a profile carrying their display name and optional avatar, shown as the author of their public notes (3.12) and SOS signals (3.16). A display name is up to 80 characters and is edited by its owner alone — an admin can end an account or change its role, and cannot rename the person behind it.
- ✅ **3.1.13** Signing in creates a server-side session, held by the client as an opaque token in an HTTP-only cookie that carries nothing about the user. A session lasts 30 days and is extended each time it is used; signing out revokes it, as does deactivation (3.1.7). Passwords are held only as hashes and are never recoverable, only reset (3.1.6).
- ✅ **3.1.14** The first Admin account is created by an operator command at deployment, from credentials held on the host rather than in the product. Re-running that command against an existing account never resets its password. Every account after the first arrives either by invitation (3.1.3) or by registration (3.1.15), and neither can produce an admin: an invitation's role is chosen by an admin, and a registration's role is not chosen at all. That is what makes 3.1.11's guarantee true from the first minute the product runs — the set of admins only ever changes because an existing admin changed it.
- ❌ **3.1.15** *Withdrawn (October 2026): the app is published on the stores for the members of one private group, so only people the group already knows may sign in. The `/sign-up` screen now says who to ask — an admin, or the operator's mailbox — and the route that created accounts was removed. Accounts are created by invitation (3.1.3) only.* ~~A person can register an account themselves, from a sign-up screen reachable without a session, by giving an email address and choosing a password. The address is not verified: the real gate on this product is not who holds an inbox but what an account is permitted to do, and an unverified address costs its owner a password-reset link they cannot receive (3.1.6) rather than costing the product anything. Registering signs the new account in immediately, in the same response, so there is no moment where the account exists and its owner is looking at a sign-in form.~~
- ✅ **3.1.16** **A registration always produces a Member**, and the request carries no role at all. Every role above Member is reached only by an admin assigning it (3.1.5) — on an account that registered exactly as on an account that was invited, through the same control in the same member list (3.19.9). A person who registers while holding an unaccepted invitation to the same address becomes a Member like anybody else; the outstanding invitation is closed, and the role it carried is the admin's to re-apply rather than something the product grants on their behalf.
- ❌ **3.1.17** *Withdrawn with 3.1.15: there is no registration route, so there is no place where an anonymous caller learns that an address has an account.* ~~Registration is the one place the product tells an anonymous caller that an address already has an account. Everywhere else that would be an enumeration oracle and is refused as one — sign-in answers identically for a wrong password and an unknown address (3.1.1), and a reset request answers identically whether or not the address is a member (3.1.6). Here it is unavoidable: an address that already has an account cannot be given a second one, and the alternative is a screen that reports a success that did not happen. The disclosure is bounded to that single fact, and is bounded again by 3.1.18 — it is why this route, alone in the product, has a rate limit.~~
- ❌ **3.1.18** *Withdrawn with 3.1.15: the route and its two budgets were removed; the budgets from 3.1.20 onward stand.* ~~Registration is rate-limited. It is the only unauthenticated route that creates anything, and the only one that answers an anonymous caller with a fact about an account (3.1.17), so it is the first place where repetition is itself the abuse; the others are 3.1.20 onward, and the full account of every budget the product holds is [rate-limits.md](rate-limits.md). Two budgets apply over the same window: one per caller, which stops a single machine from working through a list of addresses or filling the member list; and one across the whole route, which is the backstop for the same thing attempted from many addresses at once, because a per-caller budget cannot see that at all. A refused request creates nothing, costs nothing further to the caller who is already over budget, and answers with the wait before another will be accepted rather than leaving a person to guess. Both budgets are deployment configuration with defaults, because how many members sit behind one address is a fact about a congregation rather than about the software.~~
- ✅ **3.1.19** The per-caller budget is deliberately set well above any honest burst — a room of members registering together on one wifi is a single caller as far as a rate limit can tell, and refusing the twentieth person in that room would be the product breaking rather than defending itself. The consequence is accepted and named here rather than discovered: while the whole-route ceiling is spent, registration is closed to everyone, so a sustained distributed flood can deny sign-up for as long as it is paid for. That is the deliberate trade — a few hours of "try again later" is recoverable, and ten thousand junk accounts in the member list is not — and reaching the ceiling is recorded as an operational event for an admin to act on, not as one refusal among many.
- ✅ **3.1.20** Sign-in is rate-limited per caller and per account, so that an online guessing run is bounded whether it comes from one machine or many, and so that the deliberate cost of verifying a password (3.1.13) is spent only on attempts the budget allowed. The account budget is spent whether or not the address has an account, so a refusal says nothing 3.1.1 keeps quiet; and it is keyed by a hash of the address, so neither the limiter nor the log holds an address a probe supplied. A caller refused by their own budget does not spend the account's, so a machine that is already blocked cannot lock a real member out. A refused attempt verifies nothing and answers with the wait. There is no lockout and nothing for an admin to clear: the window expires by itself. Both budgets are deployment configuration with defaults, set generously enough that a member who knows their password never meets them.
- ✅ **3.1.21** A password-reset request is rate-limited per caller, with a ceiling across the route. The one-message-a-minute rule in 3.1.6 bounds what a single account can be sent; the budget bounds what a single caller, or many callers together, can make the product send at all. A refusal is an answer about the caller's request count and never about the address in the request, so the identical-response rule in 3.1.6 is kept. While the route's ceiling is spent, reset requests are closed to everyone, for the same trade 3.1.19 accepts on registration; reaching it is recorded as an operational event. Both budgets are deployment configuration with defaults.
- ✅ **3.1.22** Feedback and every upload grant are budgeted per account, at rates no honest use reaches, so that a signed-in member cannot make the product send mail or mint storage on a loop. The budget is spent on what would have left the server — a message, a URL — so a request refused on its merits costs nothing against it; each kind of grant is its own budget, so an admin's recordings and their avatar cannot lock each other out. These numbers are constants rather than configuration, because how often a person reports a bug or retries a picture does not depend on where the product is deployed.

### 🔨 3.2 Audio recordings & playback

*Every teaching exists first as a recording. Every other content type in this product — transcript, summary, mind map, video, cross-reference, search result — is derived from it.*

**Functional requirements**

- 🔨 **3.2.1** Admins and Contributors upload teaching recordings as audio files, accepting MP3, M4A, AAC, WAV and FLAC up to 200 MB per file — which covers a 90-minute teaching as a compressed export, and covers the lossless formats only for shorter recordings. The browser sends the bytes straight to media storage under a short-lived, single-purpose upload grant rather than through the application, and the recording is created only once the stored object has been checked against the same limits the screen stated before the file was chosen.
- ✅ **3.2.2** A recording is not visible to members until an admin explicitly publishes it (see 4.17.3).
- ✅ **3.2.3** Members stream any published recording.
- ✅ **3.2.4** Playback speed is adjustable across 0.5x, 0.75x, 1x, 1.25x, 1.5x and 2x. The chosen speed is a property of the account rather than of the session, so it persists across recordings and across every device that user signs in from.
- ✅ **3.2.5** Playback position is tracked per user per recording, and playback resumes from the last position on any device that user signs in from. The position is written while listening rather than only on leaving — at most once every ten seconds — and a position under five seconds is not stored at all, so opening a teaching and closing it again leaves no resume point behind.
- 📝 **3.2.6** Audio continues playing when the app is backgrounded or the device is locked, with transport controls available from the device lock screen and notification area.
- 📝 **3.2.7** Each user has a listening history recording which teachings they played, when, and how far through they got.
- 🔨 **3.2.8** A recording is marked completed for a user once they have heard 80% of it — listening time accumulated across visits with seeking excluded, so a teaching heard in two sittings completes and one scrubbed to its end does not — and completed teachings are visually distinguishable when browsing. The mark is recorded (docs/project/observability.md § 5.3, 21 October 2026); drawing completed teachings apart when browsing remains.
- ✅ **3.2.9** Members can scrub to any position in a recording, and can jump ten seconds backwards or forwards from the transport controls. The track carries two kinds of mark — the note markers of 3.12.12 and the chapter boundaries of 3.22.17. Scrubbing names the position and nothing else: which chapter is playing is read from the transport’s second line (3.22.16), and 3.22.18 is withdrawn.
- 📝 **3.2.10** Admins and Contributors can replace the audio file on an existing recording. This re-runs processing (3.4) and transcription (3.5) while preserving the recording's notes, metadata and member progress.
- ✅ **3.2.11** An admin can unpublish a recording, removing it from member view without deleting it or its associated content.
- ✅ **3.2.12** A member's landing offers the teaching they were most recently listening to, showing how far they had got. Opening it restores that position and deliberately does not start playing — a member who tapped a card has not asked for sound.
- ✅ **3.2.13** Audio is streamed through a signed URL minted per request after an authorisation check and valid for an hour, never from a publicly addressable location. The player renews the grant before it expires, so a teaching longer than an hour plays through without interruption and without the client ever learning where the file lives.
- ✅ **3.2.14** The transport travels with the member: it is docked to every member screen, so playback continues while they move between the library, a series and a recording rather than stopping when they navigate. It is one of two playback surfaces rather than the only one — the expanded view at 3.2.15 is the other — and it is the one a member uses everywhere else. It names the recording playing and, beneath it, the chapter within that recording that is playing now (3.22.16).
- ✅ **3.2.15** An expanded now-playing view, opened from the docked transport (3.2.14) and closed back to it, showing the cover artwork of what is playing (3.3.3) and the published scripture references of that teaching (3.7.5). It is a second view of one playback session rather than a second player: opening it and leaving it never interrupt the audio, and it holds no transport state of its own. A recording that belongs to no series (3.3.9) has no artwork to show and the view renders without it rather than substituting a placeholder. It names the chapter playing on the same footing as the recording (3.22.19).
- ✅ **3.2.16** An admin can correct a recording's title and the date it was recorded after it has been uploaded, from the row it is managed on in the console (3.19.3). Both are set by hand at upload (4.2) — typed in a hurry, from a name heard once — so both are correctable afterwards, and the correction changes those two fields and nothing else: the audio, the transcript, the summary and its own publication state, the chapters, the scripture references, the series and every member's saved position (3.2.5) all survive it untouched, and nothing is re-processed. It is available whether or not the recording is published: a misheard name is discovered after members start listening as often as before, and taking a teaching down to fix a spelling would cost an outage for a typo. Publication is unaffected in both directions — correcting a live teaching leaves it live and members see the new title immediately, and correcting a draft does not publish it. Because the date recorded is the sort key (3.3.1, 3.3.4, 4.2), correcting it moves the recording in the library, in the console list and within its series. Replacing the **audio** is a different act with different consequences and remains 3.2.10.

### 🔨 3.3 Content organisation & series

**Functional requirements**

- ✅ **3.3.1** Recordings are organised primarily by date recorded, newest first — the order in which teachings are naturally consumed.
- ✅ **3.3.2** Recordings that belong together are grouped into a named series. A recording belongs to at most one series.
- ✅ **3.3.3** Each series has cover artwork uploaded by an admin, used as its visual identity throughout the app and as the podcast artwork for external distribution (5.3.2).
- ✅ **3.3.4** A series view lists every recording in that series newest recorded first — the same order as the date-ordered library at 3.3.1, so the product has one answer to "what is most recent" wherever a member meets a list of teachings — numbered by position in the study, so the oldest is `01` and the numbering counts down the list, with the member's own progress (3.2.5) shown per recording.
- ✅ **3.3.5** Series carry their own title, description, date range and recording count (see 4.3). The date range and the count are computed from the recordings the reader is entitled to see rather than stored, so a member's count covers published recordings only while an admin's covers everything in the series.
- 🔨 **3.3.6** Admins and Contributors can create, rename, reorder and merge series, and can move a recording between series without losing its notes, metadata or member progress.
- 📝 **3.3.7** Series metadata is structured to satisfy podcast feed requirements from the point of creation, so a series can be published externally (3.20.2) without restructuring.
- 📝 **3.3.8** The series view surfaces the videos derived from that series' recordings alongside the recordings themselves (3.11.5.2).
- ✅ **3.3.9** A recording can exist without a series and still appear in date-ordered browsing. Most do, which is why belonging to no series is an ordinary state rather than an exception.
- ✅ **3.3.10** A recording that belongs to a series carries the series name wherever it is listed, and its page offers a route back to the series it came from. The date-ordered library is not regrouped by series — 3.3.1 stands, and the series name is a label on the row rather than a second ordering.
- ✅ **3.3.11** Admins tag recordings and series by hand from a single shared taxonomy (4.7). A tag is typed straight onto the recording's or the series' row in the console: a word that is not yet a tag becomes one in the same step, and a word that is offers the existing tag as it is typed. A series' tags are its own — they are not derived from, and are not inherited by, the recordings in it. Tagging writes nothing on the recording or series itself, so tagging a live teaching leaves it live and tagging a draft does not publish it.
- ✅ **3.3.12** Tags are managed from a dedicated console panel (3.19.15) listing every tag with how many recordings and how many series carry it. A tag can be created there ahead of use, renamed — which renames it on everything it is applied to at once — or deleted, which removes it from every recording and series it was on and changes nothing else about them. Deleting takes a confirming press that states those counts.
- ✅ **3.3.13** Members see a recording's or a series' tags as labels on its page, beneath the title. They are labels only in this iteration — not links and not filters; narrowing by tag arrives with search (3.10.8). A tag is visible to a member exactly when the thing it is on is (3.2.2): a tag applied only to unpublished teachings appears nowhere on the member surface.
- ✅ **3.3.14** A tag name is stored lowercase with whitespace trimmed and collapsed, and that spelling is its identity: `Grace`, `grace` and `GRACE ` are one tag, and creating or renaming onto a name that already exists is refused rather than merged. A name is at most 40 characters.

### 🔨 3.4 Audio processing & quality

*The ministry records in inconsistent conditions. Members should not hear that inconsistency, and neither should podcast listeners.*

*The step and its plumbing came first — every upload transcoded into a playback rendition for exact seeking (3.4.12), the original kept, playback preferring the rendition, a failure surfacing on the pipeline view. The sound work followed as a filter chain inside that same step (3.4.2–3.4.4), governed by one versioned profile (3.4.5) that an admin tunes from a console panel, hears before saving (3.4.6), and applies to what is already processed only by choosing to (3.4.7). What remains is re-processing a chosen batch from the console (3.4.8) and the podcast side of 3.4.10.*

**Functional requirements**

- ✅ **3.4.1** Every uploaded recording is automatically processed before it becomes available for playback. Processing is the first step of the pipeline (3.21.1), ahead of transcription, so the rendition members will hear exists before anything downstream spends money; transcription runs on the step completing (3.5.1). What the step does today is the transcode of 3.4.12 and nothing else.
- ✅ **3.4.2** Processing reduces background noise present in the raw recording. It is spectral noise reduction that tracks the noise floor as the recording goes rather than assuming one, so the profile says how much to take out and each recording says from where — which is what a library recorded in several rooms needs. The amount is the profile's first knob, in decibels; at zero the stage is skipped altogether.
- ✅ **3.4.3** Processing enhances voice clarity and intelligibility. The stage is three things done together: a high-pass that removes handling rumble and room boom below the voice, a lift of the presence band around three kilohertz by the profile's second knob in decibels, and a gentle two-to-one compressor that brings quiet phrases up towards the loud ones without makeup gain, because level is the next stage's job. At zero all three are skipped, so a recording that is already clear is left alone.
- ✅ **3.4.4** Processing normalises loudness so volume is consistent from one teaching to the next, including across recordings captured months apart in different rooms. It is EBU R128 normalisation to the profile's integrated target, the third knob, in LUFS, at a fixed true-peak ceiling of −1 dBTP so a lossy encode cannot clip, and a fixed loudness range of 11 LU, the broadcast figure for speech. It runs in two passes: the first measures the recording as it comes out of the two stages above, the second normalises linearly against that measurement, which keeps the dynamics of speech intact where a single pass would pump on every pause. It is the last stage and is never skipped: what every recording shares is its level.
- ✅ **3.4.5** A single named sound profile defines the processing applied to all recordings, so the library has one consistent character rather than per-recording tuning. The profile is three knobs over a fixed chain, not a filter graph an admin edits: noise reduction from 0 to 30 dB, voice clarity from 0 to 6 dB, and a loudness target from −24 to −12 LUFS, each a whole number the form, the API and the database refuse outside its range for the same reason. A chain a person can type into is a chain a typo can break for every upload until somebody notices; a knob can only be turned too far, and too far is refused. Version 1 is seeded with the product's defaults (12 dB, 3 dB, −16 LUFS) so there is never a moment when a recording could be processed under no profile, and the version in force is read once at the start of an encode and written beside the rendition it made (4.2), so a save during a long encode changes nothing about that encode.
- ✅ **3.4.6** Admins can configure the sound profile's settings and preview the effect on a sample recording before saving changes. Both live on a console panel of their own (3.19.17). The preview is thirty seconds of any recording in the library — from a minute in unless the admin names a start, clamped to the transcript's end when the teaching is shorter — rendered twice by the worker: once plain, and once under whatever the knobs say at that moment, saved or not. Both are fresh encodes of the same thirty seconds, so what differs between the two players is the profile and nothing else. A preview is a job in the ledger like any other, so it is claimed, reclaimed after a crash and readable by an operator, and it is a step the pipeline does not contain, so nothing follows it; the console asks after it every two seconds until it is heard or has failed with a reason. One preview per recording at a time: a second request while one renders is refused rather than answered with the first one's settings.
- ✅ **3.4.7** Changing the sound profile does not retroactively alter already-processed recordings unless an admin explicitly re-processes them. Saving the profile writes a new version and never edits one, because every recording records the version that produced its rendition and that number has to keep meaning what it meant; a save that changes no knob is refused rather than numbered. The profile panel lists every recording with the version it was processed under — or that it was processed before the profile existed, or that it has no rendition yet — and offers to re-process one, which produces its rendition again under the version in force and changes nothing else: the transcript, its corrections, the drafts and the chapters are untouched, because the transcript's timings describe the original and the original is unchanged. The re-process is refused while a rendition of that recording is already being written by either step, so two encodes cannot race to point the row.
- 🔨 **3.4.8** Admins can re-run processing on any individual recording or on a batch of recordings. Two individual re-runs exist, and they are different acts on purpose. From the pipeline view (3.19.4), "Process audio · Run again" carries the cascade 3.21.2.7 describes — the recording is transcribed again, its corrections are discarded, its drafts and chapters regenerated — which is why the press asks for confirmation naming all of that. From the profile panel (3.19.17), "Re-process" produces only the rendition (3.4.7). The two are different routes rather than one route with a flag, because a difference like that in a request body is a difference that gets lost. Re-running a chosen batch from the console is not yet built; the command of 3.4.13 remains the way to bring many recordings forward at once.
- ✅ **3.4.9** The original uploaded file is retained unmodified alongside the processed output, so processing can be re-run or reverted. The step never writes to the original: it is what the transcript's timings describe and what transcription still reads. A re-run writes a new rendition under a new key and repoints the recording, and the superseded rendition stays in storage, unreferenced — the same accepted price replaced artwork pays (3.3.3).
- 📝 **3.4.10** The processed output serves both in-app streaming and podcast distribution (5.3) without a separate export step.
- ✅ **3.4.11** If processing fails, the recording is flagged in the admin dashboard (3.19.4) rather than silently published or silently dropped. The failed job carries a sentence an operator can act on — that the original could not be fetched, that the encoder is not installed on the worker host, that it exited with an error and what it last said, that it did not finish inside the thirty minutes it is given, or that it reported success and stored nothing — and the pipeline halts there (3.21.2.3), so nothing is transcribed or drafted from a recording without a rendition.
- ✅ **3.4.12** The rendition is AAC audio in an MP4 container, encoded at a constant 96 kbit/s with the seek index moved ahead of the media. The container is the point rather than the codec: browsers seek an MP4 exactly, because it carries a sample-to-time index, where a variable-bitrate MP3 is seeked by estimation — measured on a real teaching, the position reported after a seek was up to nine seconds away from the audio actually playing, and every anchor on the clock (captions 3.5.10, note markers 3.12.12, chapter boundaries 3.22.17) inherited the error while the transcript's own timings were right to within a frame. Moving the index to the front lets a browser seek before it has the whole file, which is what streaming a ninety-minute teaching is. 96 kbit/s is transparent for speech and roughly a quarter smaller than a typical original; it is constant so an encode's size is predictable, and it is one named number to revisit the day the library carries music. Cover art embedded in an upload is dropped rather than carried into an audio-only container, because carrying it is what failed on exactly the files a person exports from a phone app.
- ✅ **3.4.13** Playback streams the rendition when one exists and the original otherwise (3.2.13), so a recording uploaded before the step existed keeps playing. Those recordings are brought forward by a backfill command an operator runs on the worker host. It walks every recording without a rendition, oldest first, and produces each one's rendition **outside the pipeline** — deliberately, because a step that succeeds inside it enqueues transcription, and a backfill that did so would spend the provider on every teaching and replace every transcript and its corrections in the library. It resumes where it stopped, since only recordings still without a rendition are listed, and it stops at the first failure rather than repeating one mistake at scale. It processes under the profile in force (3.4.5) and records the version, exactly as the step does; one recording at a time, the same thing is the console's "Re-process" (3.4.7).
- ✅ **3.4.14** The encoder is local tooling on the worker host rather than a paid service: which one, and where its binary lives, is deployment configuration with a default, and the step spends nothing against the daily ceiling (3.21.2.8). It is still evidenced like a paid step: the job (4.18) records which tool produced which object at what size against the original's, which is what an operator reads when a rendition sounds wrong. The bytes never pass through the queue or the application — the worker brokers short-lived signed grants and the encoder moves the file between storage and itself — and the recording is pointed at a rendition only after storage confirms the object is there. The test suite runs the same step against a stand-in that copies the original unchanged, so the pipeline's shape is exercised on machines with no encoder installed.

### 🔨 3.5 Transcription

*The transcript is the hinge of the whole product. Summaries, mind maps, video scripts, cross-references and search all read from it.*

**Functional requirements**

- ✅ **3.5.1** Every recording is automatically transcribed as soon as its audio is ready — on upload completing while audio processing (3.4) does not yet exist, and on processing completing once that step sits ahead of transcription in the pipeline (3.21.1).
- ✅ **3.5.2** The transcript is segmented and timestamped, so any passage of text maps back to a position in the audio.
- ✅ **3.5.3** Members can read the transcript on the recording page, and the transcript view follows along with playback, highlighting the currently spoken segment. The view scrolls itself to keep the highlight in sight, and stops following the moment a member scrolls it themselves — offering a control to jump back to the current line rather than fighting them for the scroll position.
- ✅ **3.5.4** Selecting any point in the transcript seeks the audio to that position. Seeking from the transcript does not start playback: a member reading a paused teaching has not asked for sound.
- 🔨 **3.5.5** Admins and Contributors can correct transcript text, which is necessary for names, scripture citations and terminology specific to the ministry. A correction restates what the line says and where it starts and ends; the speaker index (3.5.9) is not something a correction can change. Every correction records who made it and when.
- 🔨 **3.5.6** Correcting a transcript offers to regenerate the artefacts derived from it — summary (3.6), mind map (3.8.1), scripture references (3.7.1), chapters (3.22.1) and cross-references (3.9.1). The regeneration is offered and never performed unasked: declining it leaves the recording exactly as it was, and the offer covers only those artefacts that exist at the time.
- ✅ **3.5.7** The transcript records the language it was transcribed in. That language is currently pinned to English rather than detected, because the monolingual model is the more accurate one for a library that is entirely English. Detection returns as a requirement when non-English teachings do, and the field is already there to hold the answer.
- ✅ **3.5.8** If transcription fails, the recording is flagged for admin attention (3.19.4) rather than proceeding to downstream generation on bad input. If it succeeds but comes back below the accepted confidence threshold, the transcript is still written and still readable — so an admin can judge it and correct it (3.5.5) — but the pipeline halts there and is flagged, and nothing downstream is generated until an admin re-runs the step on words a human has accepted.
- ✅ **3.5.9** Each segment carries the transcription provider's anonymous speaker index where one was returned. It is an index and never a name: nothing in the product resolves it to a person, and the same voice is not the same index across two recordings. It is not editable, and a segment the provider attributes to nobody carries none.
- ✅ **3.5.10** While listening, a member can turn on captions and see the currently spoken line above the transport controls, on whichever screen they are on. Captions are off by default, and a silence between segments shows nothing rather than holding the previous line.

### 🔨 3.6 AI summaries

*One summary per recording, generated automatically but never published automatically.*

**Functional requirements**

- ✅ **3.6.1** One AI summary is generated per recording, triggered automatically when transcription (3.5.1) completes. It is two paragraphs of plain prose.
- ✅ **3.6.2** A summary is created in draft state. Members never see draft summaries.
- 📝 **3.6.3** Admins are notified in-app when a summary is ready for review (3.17.2).
- ✅ **3.6.4** Summaries are reviewed from a single Pending Reviews queue in the admin dashboard (3.19.2). A recording's row in the admin recordings list links straight to that recording's own pending items, so reviewing one teaching's drafts is one step away from the recording without a second review surface existing to drift from the first.
- ✅ **3.6.5** The review interface shows the summary in full alongside the recording title, date and word count.
- ✅ **3.6.6** Reviewing an admin has four actions available: approve, edit then approve, regenerate, or discard.
- ✅ **3.6.7** **Approve** publishes the summary immediately, making it visible to all members on the recording page.
- ✅ **3.6.8** **Edit then approve** opens an inline text editor. Plain text with line breaks is sufficient; no rich formatting is required.
- 🔨 **3.6.9** **Regenerate** discards the current draft and triggers a new generation pass. The admin can optionally supply a short prompt to steer the regeneration, and is notified when the new draft is ready. The steering prompt is a sentence rather than a second prompt and is capped accordingly; it is recorded alongside the draft it produced (4.17.5); and only one generation can be in flight for a recording at a time, so pressing twice cannot spend twice.
- ✅ **3.6.10** **Discard** permanently deletes the summary with no replacement. The recording remains publishable without one.
- ✅ **3.6.11** After publishing, an admin can still edit the summary text or unpublish it.
- ✅ **3.6.12** Unpublishing returns a summary to draft state — it is not deleted, and is no longer visible to members. The recording itself stays live, so a summary can be taken down without taking the teaching down with it.
- ✅ **3.6.13** The summary and the AI-suggested description (4.17.1) are two items of the same review queue, acted on independently. The summary carries a publication state of its own (3.6.12); the description has no second gate and becomes visible with the recording that carries it.
- ✅ **3.6.14** What the machine proposed is retained on a reviewed item after it is approved, edited or discarded, together with the model, the model version, the prompt version and any steering prompt used. A rejected draft leaves a record rather than nothing (4.17.5).

### 🔨 3.7 Scripture references

*Scripture connects each teaching to its biblical foundation, and connects teachings to each other through shared passages.*

**Functional requirements**

- 🔨 **3.7.1** Scripture references are automatically suggested from the transcript (3.5), produced as suggestions rather than published facts.
- ✅ **3.7.2** An admin reviews suggested references and can accept, edit, remove or manually add references before the recording publishes (4.17.2).
- ✅ **3.7.3** References are stored as structured citations — book, chapter, and verse or verse range — not as free text, so they can be compared across teachings.
- ✅ **3.7.4** Each reference displays the full verse text, readable without leaving the recording page.
- ✅ **3.7.5** Published references appear on the recording page alongside the summary (3.6.7), each with the chapter and the moment it is cited at (3.7.12).
- 📝 **3.7.6** Each displayed reference is a navigable link into the cross-referencing layer (3.9.4).
- 📝 **3.7.7** Members can find teachings by scripture citation through search (3.10.5).
- ✅ **3.7.8** A teaching in which no scripture is found still reaches the review queue holding an empty list, so an admin confirms that it cites none rather than the item never arriving. "Reviewed and found none" is a different fact from "nobody has looked yet", and the empty item is what makes 3.7.2's manual addition reachable for a teaching the automatic suggestion missed entirely.
- ✅ **3.7.9** Verse text is drawn from one free-to-use translation, named in deployment configuration rather than in code. The product holds one translation at a time and offers a member no choice between translations; the translation in use is named wherever its verse text is read, so nobody has to guess which words they are looking at.
- ✅ **3.7.10** A reference carries the position in the recording where the passage is cited, which is what scopes a citation to the chapter it falls in (3.22.14) and what lets a member reach the moment it was spoken (3.7.12). It is optional: a reference an admin added by hand (3.7.2) carries none and belongs to the recording rather than to any chapter. A suggestion the transcript gives no position for is not kept at all: the machine has to point at the line that cites the passage, and one it cannot place is one it cannot show was cited.
- ✅ **3.7.11** On a teaching with chapters (3.22), references are suggested chapter by chapter: each chapter is read on its own, and a passage it cites is placed in that chapter and nowhere else. A passage cited in two chapters is a reference in each, with its own position — so a teaching that returns to a passage lists it each time. What cannot be in a list twice is the same passage at the same position, or a second copy that has no position when the list already holds the passage. A teaching with no chapters (3.22.4) is read in one piece.
- ✅ **3.7.12** A teaching's references are shown in the order they are cited, not in the order of the canon. On the recording page they are grouped under the chapter each is cited in, chapters in playback order; each reference shows the moment it is cited at, and pressing that moment plays the teaching from there. References that belong to no chapter — those with no position (3.7.10) — are shown together after the chapters' own. A teaching with no chapters shows one list in the same order.

### 🔨 3.8 Mind maps

*Visual, interconnected representations of a teaching's concepts. Two distinct kinds: curated maps that belong to a recording, and personal maps that belong to a member.*

**Functional requirements**

*Recording mind maps*

- ✅ **3.8.1** A mind map is automatically generated for each recording from its transcript (3.5). It is a strict tree four levels deep — the teaching, its chapters (3.22.1), the themes spoken in each chapter, and the concepts under each theme — capped at eight themes a chapter and six concepts a theme so that a ninety-minute teaching still fits a phone; what the model proposes beyond that is dropped and counted on the job that proposed it. Each chapter's themes are read from that chapter's own stretch of transcript and nothing else, one model call per chapter, so chapters are cut before the draft is generated; a teaching too short to hold chapters (3.22.4) is mapped in one call, its themes straight under the root. It is a fourth kind of review item (4.17.6), drafted in the same step as the summary and the scripture references, and regenerated with them when a transcript is corrected (3.5.6).
- ✅ **3.8.2** Admins and Contributors can edit and curate a recording's mind map — renaming nodes, removing them, and adjusting relationships — before it is visible to members. The curation happens in the review form, on the same canvas a member will see: rename a node in place, remove it with its subtree, move it under another node, add a point under a theme. Approving publishes the tree as drawn; nothing reaches a member until then, and the same depth and breadth caps the generator keeps are refused rather than trimmed on approval.
- ✅ **3.8.3** The recording mind map is visual and interactive: members can expand, collapse and navigate between concept nodes. It is a horizontal tree, root at the left, opening with every branch unfolded; a node with children carries a fold control on its right — a chevron behind a divider running the box's full height — and pressing anywhere right of the divider folds or unfolds the branch, while the root cannot be folded. The canvas pans by touch or by dragging, and a full-screen control gives the same canvas the whole viewport. It is the `Mindmap` tab of the recording page, drawn only for a teaching whose map an admin has approved — and the `Mindmap` tab of the chapter page (3.22.13), where the chapter's own branch is drawn with the chapter as its root.
- ✅ **3.8.4** Nodes that correspond to a moment in the teaching link to that timestamp in the recording. A placed node carries a timecode chip, set a step below its label; pressing the time goes to the moment **without starting playback**, as selecting a transcript line does (3.5.4), and a small play control before the time goes there and plays.

*Personal mind maps*

- 📝 **3.8.5** Any member can generate a personal mind map from any recording or video, as a private study tool.
- 📝 **3.8.6** Personal maps are generated from the teaching transcript and its segments.
- 📝 **3.8.7** A member can generate multiple maps from the same source. Each generation creates a new entry; nothing is overwritten.
- 📝 **3.8.8** Each member has a "My Mind Maps" library, sorted by creation date, newest first.
- 📝 **3.8.9** Each library entry shows the source recording or video title, the date generated, and a thumbnail preview.
- 📝 **3.8.10** From the library a member can open a map full-screen or delete it.
- 📝 **3.8.11** Maps cannot be edited after creation. They are generated snapshots, not living documents.
- 📝 **3.8.12** Personal maps are private to their creator and are never surfaced automatically — a personal map does not appear under its source recording or in any community space.
- 📝 **3.8.13** A creator can explicitly publish a personal map to a shareable link. This is the only route by which anyone else can see it, it is set per map, and it is reversible at any time.

### 📝 3.9 Intelligent cross-referencing

*The layer that turns a list of recordings into an interconnected body of teaching. Nothing here is user-facing on its own — it powers the features that are.*

**Functional requirements**

- 📝 **3.9.1** The system automatically detects thematically similar segments across every teaching in the library, comparing at segment level rather than whole-recording level.
- 📝 **3.9.2** Related segments from other teachings are surfaced to the member while they listen, anchored to the part of the current teaching that triggered them.
- 📝 **3.9.3** Cross-references are drawn from transcripts (3.5), tags (4.7), scripture references (3.7) and detected themes.
- 📝 **3.9.4** A scripture passage cited in one teaching surfaces every other teaching citing the same passage (3.7.6).
- 📝 **3.9.5** Selecting a related segment opens that recording at the relevant timestamp.
- 📝 **3.9.6** Cross-references are recomputed when a new recording joins the library, so new teachings link into existing ones and existing ones gain links to the new arrival.
- 📝 **3.9.7** Relationships between concepts are visually represented through mind maps (3.8).
- 📝 **3.9.8** This layer supplies the recommendations used by the Flow Tracker (3.14.6) and the relevance ranking used by search (3.10.2).

### 📝 3.10 Semantic search

*One search box over the whole library that understands what a member means, not just what they typed.*

**Functional requirements**

- 📝 **3.10.1** A single search entry point queries the entire library from anywhere in the app.
- 📝 **3.10.2** Search matches on meaning, not only literal keywords: a member searching for a concept finds teachings that discuss it without using their exact words.
- 📝 **3.10.3** Results return specific segments with timestamps, not only whole recordings, so a member lands on the moment rather than the hour.
- 📝 **3.10.4** Search covers recording titles and descriptions, transcripts (3.5), published summaries (3.6.7), tags (4.7), scripture references (3.7), chapter titles and summaries (3.22) and series (3.3).
- 📝 **3.10.5** Members can search by scripture citation and find every teaching covering that passage.
- 📝 **3.10.6** Each result shows the matching passage in context, with its source recording, series and timestamp.
- 📝 **3.10.7** Selecting a result opens the recording at the matched timestamp. A result that matched a chapter's title or summary opens that chapter's page instead (3.22.13).
- 📝 **3.10.8** Results can be filtered by series, date range, tag and scripture book. *Built and then withdrawn by the operator (2026-10-25): the filters and their route are removed; a search is steered by content type, a words/meaning balance and a per-teaching cap instead.*
- 📝 **3.10.9** Search respects visibility: a member's results include all published content plus their own private notes (3.12.3) and personal mind maps (3.8.5), and never include another member's private content or any unpublished draft.
- 📝 **3.10.10** Members can restrict a search to their own notes and mind maps, to find something they know they wrote. *Built and then withdrawn by the operator (2026-10-25): the "only my notes" switch is removed; a member narrows to Notes with the content-type control instead.*
- 📝 **3.10.11** Search returns a clear empty state that distinguishes "nothing in the library matches" from "search is unavailable".
- 📝 **3.10.12** A recording's page carries a Search tab, last in the strip and drawn for every teaching, whose search box runs the same search, by meaning and by words, over that one teaching only. Pressing the tab puts the cursor in the box, and what was typed is kept while another tab is open, so coming back shows the same results. It searches as the member types, after a short pause rather than on every keystroke, so the hourly search budget is not spent per key. By default it searches transcript passages, chapters and notes, the things with a moment to play from, and keeps every matching moment rather than capping them per teaching. Each result shows its timestamp, its kind and the passage with the matched words marked, and pressing it plays the teaching from that moment while the member stays on the page. The box has a clear control and the same empty and unavailable states as 3.10.11. Offline it says search needs a connection instead of failing, while the rest of the page keeps working from the device (3.18). Visibility is unchanged (3.10.9): a member who cannot see the teaching gets no results.

### 📝 3.11 AI video generation

*Two purposes: in-house engagement, keeping members immersed in a teaching through the week, and external reach, producing social content for audiences who have never heard the ministry.*

#### 📝 3.11.1 Video types

- 📝 **3.11.1.1** Short-form reels of 30–60 seconds, generated from teaching transcripts.
- 📝 **3.11.1.2** Summary videos, longer-form visual recaps of a full teaching.
- 📝 **3.11.1.3** Only Admins and Contributors can generate videos.
- 📝 **3.11.1.4** Every generated and published video is viewable internally by all members, whether or not it is also published externally.
- 📝 **3.11.1.5** A video can additionally be published to external platforms for audiences outside the group (3.20.3).

#### 📝 3.11.2 Visual styles

- 📝 **3.11.2.1** Video style is applied from a selected preset, where each preset is a detailed description of a visual treatment.
- 📝 **3.11.2.2** Presets are curated and maintained by admins, and new presets can be added at any time.
- 📝 **3.11.2.3** Working from presets keeps output visually consistent across the catalogue rather than varying per generation.
- 📝 **3.11.2.4** Style is selected per video, not set globally.

#### 📝 3.11.3 Content sources

- 📝 **3.11.3.1** Teaching transcripts (3.5) processed through AI interpretation.
- 📝 **3.11.3.2** Manual scripts and prompts written by an admin.
- 📝 **3.11.3.3** Rows of a teaching's transcript selected manually by the creator (3.11.4.2).

#### 📝 3.11.4 Generation workflow

*The creator builds each video step by step through a guided flow.*

- 📝 **3.11.4.1** **Select source recording.** The creator opens the video creation flow from any recording page or from the admin dashboard (3.19.6). The recording's transcript loads automatically as the content source.
- 📝 **3.11.4.2** **Select transcript rows.** The transcript is shown as it already stands, one selectable row per timestamped segment (3.5.2), each with its timestamp range and text. The creator selects as many rows as they want, which combine into the video script, and can reorder them. For now the transcript's own rows are the only unit of selection: nothing regroups the transcript by topic for this flow.
- 📝 **3.11.4.3** **Choose visual style.** The creator selects from the available presets (3.11.2).
- 📝 **3.11.4.4** **Choose audio layer.** The creator chooses per video between the original voiceover, clipped from the actual recording audio, and an AI voiceover reading the script in a clean voice. Background music options are available with either choice.
- 📝 **3.11.4.5** **Review and generate.** The creator sees a summary of their selections — transcript rows, style, audio choice and estimated duration — then confirms and triggers generation. Generation runs in the background; the creator is not blocked from other work and is notified in-app when it completes (3.17.2).
- 📝 **3.11.4.6** **Review and publish.** The creator previews the generated video and either approves it, making it visible to all members, or discards it and starts over. There is no partial editing of generated output: it is approve or discard.
- 📝 **3.11.4.7** If generation fails, the creator is notified with the reason and the flow's selections are preserved so they can retry without rebuilding the video from scratch.

#### 📝 3.11.5 Catalogue & storage

- 📝 **3.11.5.1** All published videos are stored permanently as a growing catalogue.
- 📝 **3.11.5.2** Each video is classified under the series of its parent recording (3.3.8).
- 📝 **3.11.5.3** A separate view collects videos intended for external distribution.
- 📝 **3.11.5.4** Videos inherit tags from their parent recording by default, and an admin can override them (4.8).
- 📝 **3.11.5.5** An admin can unpublish or delete a video from the catalogue.

### 🔨 3.12 Timestamp notes

*Notes replace generic comments as the primary engagement mechanism. A note is tied to a specific moment in a teaching, not to the teaching as a whole.*

**Functional requirements**

- ✅ **3.12.1** Members can write a note at any point in a recording, anchored automatically to the current playback position.
- ✅ **3.12.2** **Public notes** are visible to all members under the recording, at their respective timestamps.
- ✅ **3.12.3** **Private notes** are visible only to their author, for personal study and reflection.
- ✅ **3.12.4** The author selects public or private at the time of writing.
- ✅ **3.12.5** Notes are plain text with a 1,000 character limit. A note may also carry pictures (3.12.22), and one that does may carry no text at all (3.12.23).
- ✅ **3.12.6** Any public note can carry a reply thread.
- ✅ **3.12.7** Threads are one level deep: members reply to a note, but cannot reply to a reply.
- ✅ **3.12.8** Private notes have no threads — they are personal and non-collaborative.
- ✅ **3.12.9** Members can edit or delete their own notes at any time.
- ✅ **3.12.10** Admins can delete any public note or reply.
- ✅ **3.12.11** Public notes are displayed chronologically by timestamp on the recording page.
- ✅ **3.12.12** Notes are rendered as markers on the audio progress bar (3.2.9), so members can jump directly to noted moments.
- ✅ **3.12.13** Members can react to any public note with an emoji from a constrained picker of six reactions.
- ✅ **3.12.14** A member has one reaction per note, changeable by selecting a different one.
- ✅ **3.12.15** Admins can pin any number of public notes on a recording. Pinned notes appear above the main note list, each with a visual indicator.
- ✅ **3.12.16** The author of a public note is notified when someone replies to it (3.17.2).
- 📝 **3.12.17** Members can pin notes to Highlights (3.15.3) — their own, and any other member's public note they can read, replies included; a reply's entry opens at its thread's moment. (Widened from one's own top-level notes by the operator's decision.)
- ✅ **3.12.18** Deleting a note that carries replies leaves a placeholder in its position, holding the moment it was written at, its marker on the progress bar (3.12.12) and the replies underneath it. One member deleting their own note does not delete the replies other members wrote to it. A note with no replies is removed outright, and a placeholder is never pinned (3.12.15).
- ✅ **3.12.19** A deleted note’s text is returned to nobody — its author and an admin included — and the placeholder says only that the note was removed, never who removed it. The record of who removed it is the audit log (3.12.10).
- ✅ **3.12.20** A member can clear their reaction to a note by selecting the one they have already chosen (3.12.14).
- ✅ **3.12.22** A note or a reply can carry up to three images. The browser shrinks each to at most 1,600 pixels on its longest edge and re-encodes it to WebP before upload, through the same grant-then-upload path a series cover and an avatar take; the member sees a strip of thumbnails under the text, and a press opens the picture full size with a way to the next and the previous. A note written offline keeps its pictures on the device and uploads them when the outbox flushes (3.18).
- ✅ **3.12.23** A note with at least one picture needs no words. Where a sentence about the note is needed — the bell's notice of a reply, an excerpt — a note of pictures alone reads as “Photo”.
- ✅ **3.12.24** The author can add and remove pictures when editing a note, and remove one picture from it without editing. An admin can remove a single picture from any public note, or the whole note (3.12.10); either is logged as moderation. Deleting a note removes its pictures with its words (3.12.19), and a member who deletes their account takes the pictures on their private notes with them (3.1.9).
- ✅ **3.12.25** Each picture may carry a short description of up to 200 characters, read to a screen reader in the picture's place. A picture with none is announced as “Image 2 of 3” rather than as nothing.
- ✅ **3.12.21** The author of a public note is notified when someone reacts to it (3.17.16). One member changing their reaction replaces their earlier notice rather than adding a second, and clearing a reaction sends nothing.

### 📝 3.13 Reflective questionnaires

*Questionnaires move members from passive listening into meditation, personal application and spiritual practice. They are contemplative tools, not assessments.*

**Functional requirements**

- 📝 **3.13.1** Each recording can have one admin-curated reflective questionnaire attached to it.
- 📝 **3.13.2** Questionnaires are created and managed by admins only.
- 📝 **3.13.3** Questions are written manually by the admin. There is no AI generation of questionnaire content.
- 📝 **3.13.4** Three question types are supported: open reflection, multiple choice, and scripture reference prompts.
- 📝 **3.13.5** A questionnaire appears on the recording page below the summary and is accessible to all members.
- 📝 **3.13.6** Members complete a questionnaire at their own pace, with no time limit and no enforced question order.
- 📝 **3.13.7** Members can save partial progress and return to finish later.
- 📝 **3.13.8** Responses are private to the member who wrote them.
- 📝 **3.13.9** Members can return and update their responses at any time.
- 📝 **3.13.10** Questionnaires are never graded or scored, and no correct answers exist.
- 📝 **3.13.11** Admins can edit a questionnaire after members have responded. Existing responses are preserved and remain attached to the questions they answered.
- 📝 **3.13.12** A recording without a questionnaire displays no questionnaire section at all.

### 📝 3.14 Flow tracker

*For the member who has lost the thread of the teaching. It identifies where they fell behind and gives them a route back in. It is a self-reflection and recommendation tool, never a test: the question is not whether they remember a teaching but whether they have been able to live it out.*

**Functional requirements**

- 📝 **3.14.1** The Flow Tracker is its own page, reached from the navigation menu (the same menu that carries Highlights, 3.15.5). It is not offered on a series page or on the profile. (Originally profile and series page; the operator moved it to the menu.)
- 📝 **3.14.2** Starting a session, the member picks the teachings to introspect on — one or several, in any combination — from a single chronological list of every published teaching, newest first, each row carrying cover, title, series label and date, and a tick that says whether it is picked. Beneath the list, a line states how many teachings and how many questions the session will cover before the member confirms. The session asks about exactly the picked teachings and nothing else. (Originally a single pick that ran from that teaching to the most recent one; the operator changed it to a free pick.)
- 📝 **3.14.3** The system assembles one question per chapter (3.22) of every picked teaching, from the most recent picked teaching back to the oldest. A teaching too short to hold chapters (3.22.4) contributes one question for the whole teaching instead, so it still appears once. A chapter whose question has not been generated yet is skipped silently.
- 📝 **3.14.4** Questions are generated from teaching content as a step in the content pipeline (3.21.1): when a recording's chapters are generated, each chapter receives one self-reflection question written from its title and summary, asking how the member has lived that chapter out rather than whether they recall it. A chapterless recording receives one question written from its summary. Questions are stored on the chapter (or on the recording, for the chapterless case) and go live with the recording (3.22.6), with no review gate of their own. Admin-curated tag question banks (3.14.11) add to, and never replace, generated questions.
- 📝 **3.14.5** Questions are presented one per screen, in reverse chronological order — from the latest picked teaching back to the oldest, and within a teaching from its last chapter back to its first. The screen shows the teaching's cover, title and date, the chapter's title and summary, the question, and a progress line (position in the session). Answering advances to the next question; the member can step back to change an answer, and can leave at any point. The bottom transport (3.2) is hidden on the start screen and for as long as the session is asking; it returns on the reading list, which offers playback.
- 📝 **3.14.6** Each question is answered on one five-point scale, drawn as five radio buttons in a row from 1 to 5, with only the ends worded: 1 is *I have not engaged with that yet* and 5 is *I've experienced transformation*. A rating of 3 or below indicates a gap; 4 and 5 do not. (Originally five worded answers of which the first, second and fourth were gaps; the operator changed it to the numbered scale.) Where a response indicates a gap, the system recommends the chapter the question came from and, where cross-references exist for that chapter's segments (3.9.8), the most related chapters of other teachings beneath it. Recommendations work from day one on the chapter alone and grow richer as 3.9 lands.
- 📝 **3.14.7** Each recommendation links directly to the relevant recording at the chapter's start timestamp (play from there) and to the chapter's own page (3.22.13).
- 📝 **3.14.8** Flow Tracker sessions and responses are strictly private to the member. No result is visible to admins or to other members, and nothing aggregates across members.
- 📝 **3.14.9** There is no score, grade or pass mark. The output is a list of the parts the member might want to focus on — *your route back in* — grouped by teaching from the oldest picked forward, so the member reads the teachings in the order they were given. Each row names the chapter, shows the member's own rating as a quiet label, offers the two links of 3.14.7, nests any related chapters beneath it, and can be ticked off as done. Ticks are the member's own bookkeeping and change nothing else.
- 📝 **3.14.10** A member can run the Flow Tracker as often as they like. One session is in progress at a time: the Flow Tracker page shows it with a *Continue* control, or a *Start* control when there is none, and starting a new session while one is in progress asks to abandon the current one first. Completed sessions are kept and listed beneath by date, each opening its reading list, and each can be deleted from that list after a confirmation; the session in progress cannot be deleted, only abandoned. A session snapshots the question text and the chapter it points at as asked, so answered items survive later chapter edits; an unanswered item whose chapter no longer exists is dropped from the session.
- 📝 **3.14.11** Admins curate questions from the admin dashboard (3.19.7) in two places. The generated question is edited in place on the chapter, in the same editor as the chapter's title and summary (3.22.7). A per-tag question bank on the Tags panel (3.19.15) lets admins write questions attached to a tag; a session asks each such question once when its range includes a teaching carrying that tag.
- 📝 **3.14.12** Questions follow their chapters. Regenerating chapters (3.22.8) regenerates their questions and the confirmation names the questions among what it discards; splitting or merging chapters (3.22.7) regenerates the question of every chapter the edit produced. Editing a chapter's title or summary leaves its question as it is.

### 📝 3.15 Highlights playlist

*A personal, private library of the moments that mattered most to each member.*

**Functional requirements**

- 📝 **3.15.1** Any member can pin a full recording to their Highlights. (The control for this was removed from the interface by the operator's decision; the entry kind remains in the API and the playlist.)
- 📝 **3.15.2** Any member can pin a specific segment of a recording, capturing the moment rather than the whole teaching.
- 📝 **3.15.3** Members can pin timestamp notes they can read — their own, or another member's public note (3.12.17).
- 📝 **3.15.4** Pinning is available while listening, from the transport bar; from a chapter's page; and on one's own notes. (The recording page's header and the series view's rows carried a whole-teaching pin until the operator removed both.)
- 📝 **3.15.5** Highlights are accessible as their own page, from the navigation menu and from a *View highlights* line on the dashboard. (A section of the member's profile until the operator moved it out.)
- 📝 **3.15.6** Highlights display as a playlist, each entry showing its title, series, date pinned, and either a brief description or the note text if a note was pinned.
- 📝 **3.15.7** Playing an entry from Highlights opens the recording at the relevant timestamp.
- 📝 **3.15.8** Members can remove any entry at any time.
- 📝 **3.15.9** Highlights are private to the member and are not visible to other members or to admins.

### ✅ 3.16 SOS signal

*A prayer emergency channel. Any member can reach the whole group, and the group can respond.*

| Colour    | When to use                                           |
| :-------- | :---------------------------------------------------- |
| 🔴 Red    | Immediate crisis — acute danger or medical emergency |
| 🟠 Orange | Serious situation needing prompt prayer               |
| 🟡 Yellow | Difficult but not urgent — an ongoing struggle       |
| 🟢 Green  | General prayer request, no urgency                    |

**Functional requirements**

- ✅ **3.16.1** Any member can raise an SOS signal, selecting one of the four urgency colours above.
- ✅ **3.16.2** A signal carries a short free-text description of what prayer is needed.
- ✅ **3.16.3** Raising a signal broadcasts it to the entire group through the notification system (3.17.2), at every urgency level.
- ✅ **3.16.4** Signals appear in a dedicated SOS section listing all open signals, most urgent and most recent first. The way in is a card on the member landing — the open count at each colour, the three most urgent signals and a Raise control — rather than an entry in the main navigation.
- ✅ **3.16.5** Members can acknowledge a signal with a single "praying" response, and the signal shows how many members have done so. The press is a toggle, and the signal's page names who is praying. A member may press without their name: they are counted, and the page says how many are praying anonymously rather than who. (The anonymous option was added by the operator.)
- ✅ **3.16.6** Members can reply to a signal with a short message of encouragement or scripture. A reply is not edited after posting; its author can delete it, and an admin can delete any.
- ✅ **3.16.7** The member who raised a signal is notified when someone replies to it.
- ✅ **3.16.8** The author can close their own signal when the situation is resolved, optionally adding a closing note.
- ✅ **3.16.9** An admin can close any signal, without a closing note — the note is the author's.
- ✅ **3.16.10** Closed signals move out of the open list into a resolved view, where they remain visible to the group rather than being deleted.
- ✅ **3.16.11** An admin can remove a signal entirely if it is inappropriate or raised in error. Removal deletes the signal, its replies and its acknowledgements outright, and the notifications that pointed at it go with it.
- ✅ **3.16.12** A member can have a limited number of open signals at once, so the channel keeps its urgency. The limit is ten; the eleventh is refused with a sentence saying to close one first.
- ✅ **3.16.13** Signals and their replies are visible to all members. There is no private SOS. A signal may be raised anonymously, by the operator's later decision: everybody but its author then reads "Anonymous" in place of the name and picture, on the board, on the signal's page and in the notice that announces it; the author still reads their own name, and admins can still close or remove it. Replies are never anonymous.

### 🔨 3.17 Notifications

*One event model, delivered through two channels. Both channels reflect the same events.*

**Delivery channels**

- 📝 **3.17.1** Push notifications reach the member at device level, working when the app is backgrounded or closed, on the web PWA and in the store-distributed app alike (5.2.5).
- ✅ **3.17.2** An in-app notification centre, reachable from a bell in the main navigation, lists the same events for any signed-in member.
- ✅ **3.17.3** The bell shows an unread count, and opening a notification takes the member to the content that triggered it. A member can also mark one notification, or every notification, as read without opening it. An admin announcement (3.17.9) opens nothing — the notification is the message — and is marked read by pressing it.

**Events**

| #       | Event                     | Trigger                                                 | Who receives it              |
| :------ | :------------------------ | :------------------------------------------------------ | :--------------------------- |
| 3.17.4  | New recording published   | An admin publishes a recording (3.2.2)                  | All members                  |
| 3.17.5  | New video published       | A video is approved and published (3.11.4.6)            | All members                  |
| 3.17.6  | Note reply                | Another member replies to your public note (3.12.16)    | Note author                  |
| 3.17.7  | SOS raised                | A member raises a signal (3.16.3)                       | All members                  |
| 3.17.8  | SOS reply                 | A member replies to your signal (3.16.7)                | Signal author                |
| 3.17.9  | Admin announcement        | An admin sends a manual broadcast                       | All members                  |
| 3.17.10 | ~~Summary ready for review~~ | ~~An AI summary reaches draft state (3.6.3)~~ — removed by the operator: pipeline updates raise no notice; the review queue is where a draft is read | ~~Admins~~ |
| 3.17.11 | Video generation complete | Generation finishes or fails (3.11.4.5)                 | The creator who triggered it |
| 3.17.12 | Processing failure        | Audio processing or transcription fails (3.4.11, 3.5.8) | Admins                       |
| 3.17.16 | Note reaction             | Another member reacts to your public note (3.12.21)     | Note author                  |
| 3.17.17 | New release announcement  | An admin announces a new release of the product (3.17.18)     | All members            |

Seven rows reach the in-app centre today — 3.17.4, 3.17.6, 3.17.7, 3.17.8, 3.17.9, 3.17.16 and 3.17.17. Push (3.17.1) is unbuilt for every row. *All members* means every active account at the moment of the event: a deactivated account is not written to, and reactivating it does not back-fill what it missed.

**Preferences**

- 📝 **3.17.13** Members can turn push delivery on or off per event category, while the in-app centre continues to receive everything.
- 📝 **3.17.14** Admin announcements and SOS signals can be muted by a member like any other category — the group does not override individual choice. Admin announcements (3.17.9) and release updates (3.17.17) are two separate switches, so a member can keep one and mute the other.
- ✅ **3.17.15** Admins compose and send announcements from the admin dashboard (3.19.8), choosing between the two kinds the console offers: an admin announcement (3.17.9) and a new-release announcement (3.17.17). Both take a title and a message and go to every active account at once; a send cannot be recalled, so the console asks for a confirming press.
- ✅ **3.17.18** A new-release announcement is the product speaking rather than the admin: it is labelled “New release”, not as a message from a person, and opening it takes the member to the release note that shows the feature (3.17.19). The admin picks the release note from a dropdown of the posts that exist when sending, and the product refuses a post that no longer exists — so announcing a feature is: write its release note, then announce it. Not every release note has to be announced, and deleting a post moves the notifications that opened it to the release notes list rather than leaving them on a missing page.
- ✅ **3.17.19** A release notes page, reached from the menu, lists every release note an admin has posted, newest first, each with its title, the first of its words and the day it was published; pressing one opens the post on its own page. A post is rich text — headings, bold, italic, underline, strikethrough, lists, quotes, code, links — and can carry pictures (GIFs included) and YouTube videos. Release notes replace the onboarding system: there is no first-sign-in tour and no per-feature walkthrough.

### 📝 3.18 Offline support & downloads

*Members listen on commutes, in transit and in places with no signal. Offline is a core mode of use, not a degraded fallback.*

**What is available offline**

- 📝 **3.18.1** Downloaded recordings play offline with full speed control (3.2.4) and resume position (3.2.5).
- 📝 **3.18.2** Mind maps are viewable offline (3.8).
- 📝 **3.18.3** Published summaries (3.6), scripture references (3.7) and chapters (3.22) attached to downloaded recordings are available offline. A downloaded recording carries every chapter of it: a chapter is a span of the same audio rather than a file of its own, so there is nothing to download separately and nothing to download twice.
- 📝 **3.18.4** Timestamp notes on downloaded recordings are readable offline.

**Downloading**

- 📝 **3.18.5** Every recording page carries a download control for that single recording.
- 📝 **3.18.6** Every series page carries a "Download all" control that queues the entire series in one action.
- 📝 **3.18.7** Downloads are queued and run in the background while the member continues using the app.
- 📝 **3.18.8** A progress indicator shows active downloads, both per item and for the overall queue.
- 📝 **3.18.9** Already-downloaded items carry a visual indicator wherever they appear.

**Managing downloads**

- 📝 **3.18.10** A dedicated Downloads section in the member's profile lists all downloaded content, each entry showing title, series, file size and date downloaded.
- 📝 **3.18.11** Members can delete individual downloads to reclaim device storage, and can see total storage in use.
- 📝 **3.18.12** When a recording is unpublished (3.2.11) or deleted, existing downloads of it are removed from members' devices on next sync.

**Offline behaviour**

- 📝 **3.18.13** When offline the app presents only content that is actually available, rather than showing entries that fail on selection.
- 📝 **3.18.14** Playback progress and resume position are stored locally and synced to the server when connectivity returns.
- 📝 **3.18.15** Notes written offline are stored locally and sync when connectivity returns (3.12).
- 📝 **3.18.16** The app clearly indicates when it is operating offline and when a sync is pending.
- 📝 **3.18.17** On the browser-delivered PWA, where downloaded media lives in storage the browser may cap or reclaim, a download that would not fit is refused before it starts rather than failing partway. The app reads what the device has free, and a "Download all" (3.18.6) larger than that says what the series needs and what is available, and offers the most recent recordings that do fit. Store builds hold downloads on a filesystem the OS does not evict (5.2.1) and are not subject to this.
- ✅ **3.18.18** Beyond a new note (3.18.15) and the listening position (3.18.14), these actions work with no connection: they show their result at once, are kept on the device in the order they were made, and are sent when connectivity returns. **Notes** on a downloaded recording — replying, editing, deleting, reacting; filing a note into folders, and creating, renaming and deleting folders. **Highlights** — adding and removing one on a moment, a chapter or a note. **Playback speed.** **Prayer requests** — raising one, replying, praying and un-praying, closing your own, reporting. **Flow Tracker** — starting a session, answering, marking a reading-list row, leaving and deleting a session. **Notifications** — marking one or all read, changing a notification switch, and turning push on for the device (the permission prompt is answered at the press; the device is registered on reconnecting). The screens these live on — My notes, Highlights, Prayer requests, Flow Tracker, the notification centre and its settings — open offline showing what the device last read, as changed by what the member has done since. An action on something the device holds no copy of (a note on a recording that is not downloaded, a prayer request never opened) is refused with a sentence rather than queued. When the server refuses a queued action on reconnecting — the note was removed meanwhile, the request was closed — the member is told in a notice and the action is dropped.
- ✅ **3.18.19** A queued action is applied once however many times it is sent: each carries a key the device minted, the server keeps its first successful answer under that key, and a repeat is answered from it without being applied again — so a connection that drops between the action and its answer cannot produce a second reply, a second prayer request or a second session.

### 🔨 3.19 Admin dashboard

*The single surface from which the platform is run. Every admin and contributor capability is reachable from here.*

**Functional requirements**

- 🔨 **3.19.1** A dashboard available to Admins and Contributors, with each user seeing only the capabilities their role permits (3.1).
- 🔨 **3.19.2** A Pending Reviews queue collecting everything awaiting admin action: draft summaries (3.6.4), suggested metadata and scripture references (4.17.2), and back-catalogue items (3.21.3.4).
- ✅ **3.19.3** Recording upload and the metadata review form (4.17.2), including the publish action (3.2.2). Each recording's row also carries the corrections an admin makes by hand rather than through the review queue: its title and the date it was recorded (3.2.16), and the series it belongs to (3.3.2). Neither is an entry in Pending Reviews, because neither is something a machine proposed for a person to approve.
- ✅ **3.19.4** A processing status view showing which recordings are in processing, transcription or generation, which have failed and why each failure happened, with a control to re-run any single step (3.21.2.4). Every run of a step is kept rather than overwritten, so an admin reads the latest attempt and can still see that it was the third. The view refreshes itself while work is in flight and stops asking once nothing is running.
- 🔨 **3.19.5** Series management (3.3.6), including artwork upload.
- 📝 **3.19.6** Video creation entry point and generation status (3.11.4.1).
- 📝 **3.19.7** Questionnaire authoring (3.13.2) and Flow Tracker question curation (3.14.11): generated questions edited on the chapter, tag question banks on the Tags panel.
- ✅ **3.19.8** Announcement composition and broadcast (3.17.15), with the list of past sends — who sent each, when, and how many accounts it reached.
- ✅ **3.19.9** User management: invitations, role assignment, deactivation and the member list (3.1.3–3.1.7). The list is every account, however it arrived — registered (3.1.15) and invited accounts are one list with one set of controls, because an admin managing roles is not interested in which door somebody came through.
- 📝 **3.19.10** Audio processing settings and sound profile configuration (3.4.6).
- 📝 **3.19.11** External publishing status and queues (3.20.6).
- ✅ **3.19.12** SOS oversight: close any signal, remove any signal, remove any reply (3.16.9, 3.16.11). The controls are on the signal's own page in the member app, shown to an admin and refused by the API to anybody else, rather than a panel on the dashboard — the operator's decision when 3.16 shipped, because an admin reading a signal is already where the decision is made.
- ✅ **3.19.13** Every automated step records what it cost to run — provider, model, billed quantity, spend and the provider's own request id — against the recording that caused it, so the running cost of the library is measured rather than estimated.
- ✅ **3.19.14** Chapter editing on a recording — retitling, rewriting a summary, moving a boundary, splitting and merging (3.22.7). It is not an entry in the Pending Reviews queue, because chapters carry no gate of their own (3.22.6).
- ✅ **3.19.15** Tag management (3.3.12): every tag with its counts, and the controls to create, rename and delete one. Applying a tag is a control on the recording's and the series' own rows (3.3.11), not on this panel.
- ✅ **3.19.16** The processing view shows what paid work has cost today against the day's ceiling (3.21.2.8), split by the step that spent it, and an admin can raise the ceiling for the rest of that day, with the raise recorded against them and shown to the next admin who looks. The raise is the whole ceiling for the day rather than an increment, cannot go below the configured default, and is capped so a mistyped amount cannot become an open budget. A re-run or a regenerate that the ceiling would refuse is refused at the press, with the same numbers, rather than a minute later as a failed row.

- ✅ **3.19.17** A sound profile panel (3.4.5–3.4.7): the version in force with who saved it and why, the three knobs as sliders with Save disabled while nothing has changed, a preview of any recording under the knobs as they stand (3.4.6) heard as two players side by side, and every recording with the version that processed it and a control to re-process that one recording's rendition alone. It refreshes itself while a preview or a re-process is running and stops asking once nothing is. Admin only, at every route behind it as well as at the panel.

- ✅ **3.19.18** Release notes management (3.17.19): every post with when it was published and last edited, and the controls to add, edit and delete one. A post is written in a rich text editor with a toolbar for formatting, links, pictures and GIFs (uploaded from the device, up to 10 MB each) and YouTube videos (added by link). A post is live as soon as it is saved; nobody is notified until an admin sends a new-release announcement that points at it (3.17.18). Deleting asks for a confirming press.

### 📝 3.20 External distribution

*Publishing outward happens from inside the app. No manual export, no re-upload, no separate tooling.*

**Functional requirements**

- 📝 **3.20.1** Only Admins can publish to external platforms.
- 📝 **3.20.2** Admins publish a teaching series to Spotify as a podcast, following the feed and episode mapping at 5.3.1.
- 📝 **3.20.3** Generated video reels (3.11) are published to Instagram, TikTok and LinkedIn from the video catalogue.
- 📝 **3.20.4** An admin publishes an episode to Spotify directly from the recording page once the recording is live in the app.
- 📝 **3.20.5** For video, an admin selects a video, chooses one or more target platforms, writes a caption per platform, and either publishes immediately or schedules for later.
- 📝 **3.20.6** Each social platform has its own publishing queue, visible in the admin dashboard (3.19.11). Spotify has no queue, because nothing is pushed to it: a recording is either in its series' feed or it is not (5.3.6).
- 📝 **3.20.7** Publication status is tracked per item per social platform, so an admin can always see what has gone out where. Spotify is tracked per series rather than per episode — the feed's health and when Spotify last read it — because no per-episode status exists to track (5.3.6).
- 📝 **3.20.8** Every external publish is logged with timestamp, platform, item and the admin who triggered it, for audit purposes.
- 📝 **3.20.9** A failed external publish surfaces the reason and can be retried without rebuilding the item.
- 📝 **3.20.10** Series metadata — title, description and cover artwork (3.3.3, 3.3.5) — populates the podcast feed automatically rather than being re-entered.

### 🔨 3.21 Content pipeline & back-catalogue processing

*The operational rhythm the product exists to support, and the mechanism for bringing years of existing teaching into it.*

#### 🔨 3.21.1 Weekly pipeline

| Step | Action                                                              | Owner               | Feature          |
| :--- | :------------------------------------------------------------------ | :------------------ | :--------------- |
| 1    | Record teaching session                                             | Teacher / Admin     | —               |
| 2    | Upload recording                                                    | Admin / Contributor | 3.2.1            |
| 3    | Audio processing: noise reduction, voice enhancement, normalisation | Automated           | 3.4              |
| 4    | Transcription                                                       | Automated           | 3.5              |
| 5    | Summary and scripture references drafted; chapters generated        | Automated           | 3.6, 3.7, 3.22, 4.17.1 |
| 6    | Mind map generated                                                  | Automated           | 3.8.1            |
| 7    | Cross-references computed against the existing library              | Automated           | 3.9.6            |
| 8    | Metadata, summary and references reviewed and approved              | Admin               | 4.17.2           |
| 9    | Recording published, members notified                               | Admin               | 3.2.2, 3.17.4    |
| 10   | Reflective questionnaire authored and attached                      | Admin               | 3.13             |
| 11   | Video content produced from the teaching                            | Admin / Contributor | 3.11             |
| 12   | Members listen, annotate, reflect                                   | All members         | 3.2, 3.12, 3.13  |
| 13   | External distribution to Spotify and social platforms               | Admin               | 3.20             |

#### 🔨 3.21.2 Pipeline requirements

- 🔨 **3.21.2.1** Steps 3 through 7 run automatically on upload without admin intervention.
- ✅ **3.21.2.2** Steps 3 through 7 produce drafts only. The pipeline does not advance past step 8 without the admin confirmation required by 4.17.3.
- ✅ **3.21.2.3** A failure to produce an automated step's artefact halts that recording's pipeline and flags it (3.19.4) rather than publishing partial results. A failure in something a step layers on top of its artefact — verse text fetched for a citation it has already produced (3.7.4) — degrades that convenience instead, and the step succeeds.
- ✅ **3.21.2.4** An admin can re-run any individual automated step for a recording without re-running the whole pipeline.
- ✅ **3.21.2.5** Nothing retries by itself. A failed step stays failed until an admin re-runs it, so a failure that spends money at a provider cannot repeat unattended overnight.
- ✅ **3.21.2.6** Every step is executed at least once and every step is idempotent, so a run that is interrupted leaves no partial result. Work left behind by a process that stopped mid-step is reclaimed rather than lost, and becomes re-runnable through 3.21.2.4.
- ✅ **3.21.2.7** Re-running a step re-runs the steps that depend on it: re-transcribing a recording regenerates the draft summary and description built on the old words, and discards the transcript corrections made against them. That is why a re-run of that particular step asks for confirmation and the others do not.
- ✅ **3.21.2.8** Paid steps run only while the day's spend is under a ceiling. What a step cost is already recorded on its job (3.19.13), so the day's spend is the sum of those records since the UTC day began, and a step reached after the ceiling fails naming the ceiling, spends nothing, and is re-run through 3.21.2.4 once the ceiling is raised (3.19.16) or the day ends. The check is made on the total before a step starts, so a step that begins under the ceiling is allowed to finish over it; the true cap is the ceiling plus one step, stated rather than hidden. The ceiling is a deployment setting with a default, and the raise is bounded so it cannot be mistyped into no ceiling at all.

#### 📝 3.21.3 Back-catalogue processing

- 📝 **3.21.3.1** Historical teachings can be uploaded in bulk rather than one at a time.
- 📝 **3.21.3.2** Bulk-uploaded recordings run through the same pipeline: processing, transcription, summary, scripture references, chapters, mind map and cross-referencing.
- 📝 **3.21.3.3** Batch processing is rate-limited and runs in the background so it does not delay the current week's upload.
- 📝 **3.21.3.4** AI populates the fields it suggests (4.17.1) in bulk, and an admin reviews them through the Pending Reviews queue (3.19.2) rather than opening each recording individually.
- 📝 **3.21.3.5** An admin can approve a batch of reviewed recordings in one action.
- 📝 **3.21.3.6** Back-catalogue recordings can be assigned to series in bulk.

### 🔨 3.22 Chapters

*A ninety-minute teaching moves through several themes. Chapters name them, so a member can find the part they came back for — and see everything the product holds about that part in one place.*

**Functional requirements**

- ✅ **3.22.1** Every recording is divided into chapters — named spans of the teaching — generated automatically from the transcript (3.5) as its own step in the pipeline (3.21.1).
- ✅ **3.22.2** Chapters tile the recording exactly: the first begins at the start of the audio, each one ends where the next begins, and the last ends at the end. There are no gaps and no overlaps. That is what makes "the chapter playing now" always answerable, and what puts every note, every citation and every transcript line in exactly one chapter rather than in none or in two.
- ✅ **3.22.3** A chapter carries a title and one short summary of one to three sentences, both AI-generated and both editable by an Admin or Contributor. It carries no artwork of its own: a chapter is shown under the cover of the recording it belongs to (3.3.3), because a chapter is part of a teaching rather than a second thing to brand.
- ✅ **3.22.4** Chapters are cut where the teaching turns, at a length in the range of five to twelve minutes, aiming at eight. A recording too short to hold two of them gets none, and every surface that would show chapters leaves them out rather than offering a single row that is the whole teaching.
- ✅ **3.22.5** A chapter boundary falls on the start of a transcript segment (3.5.2), never inside one. No chapter opens half a sentence in, and the lines a chapter contains are exact rather than rounded.
- ✅ **3.22.6** Chapters have no review gate of their own. They become visible with the recording that carries them, exactly as the AI-suggested description does (3.6.13) — nothing reaches a member early, because the recording's own publication (3.2.2) is the gate they pass. This is not an exception to 4.17.3: a chapter cannot be published or withdrawn independently of the teaching it divides, so a second gate would be a second answer to a question 3.2.2 already answers.
- ✅ **3.22.7** Admins and Contributors edit chapters in place on the recording: retitle one, rewrite its summary, move a boundary, split a chapter in two, or merge two adjacent ones. A boundary is one thing shared by the pair either side of it — moving it ends one chapter and starts the next in a single action — so the tiling at 3.22.2 cannot be broken by editing.
- ✅ **3.22.8** Re-running chapter generation on a published recording asks for confirmation first, naming what it discards — every title, summary and boundary a human has changed — and then replaces what members are seeing. It is the second automated step that destroys human work, and it is confirmed for the same reason re-transcribing is (3.21.2.7).
- ✅ **3.22.9** A run either replaces the whole list or leaves the previous one standing. The tiling is the artefact, and half of one is not a smaller artefact — so a failed or interrupted generation flags the recording (3.21.2.3, 3.21.2.6) and changes nothing a member can see.

*On the recording page*

- ✅ **3.22.10** The recording page carries a Chapters tab alongside Scripture, Notes and Transcript, listing every chapter in order — its number, its title and the time it starts. A recording with no chapters (3.22.4) does not show the tab at all, which is the line the page already draws for a teaching that cites no scripture.
- ✅ **3.22.11** The list carries a search field that filters it by chapter title and summary as the member types. It searches the chapters of the teaching in front of them and nothing else; searching the library is 3.10.
- ✅ **3.22.12** Selecting a chapter's row opens that chapter's page and does not start playback — a member who tapped a chapter has not asked for sound (3.2.12, 3.5.4). Each row also carries a play control, which seeks to the chapter's start and plays.

*The chapter page*

- ✅ **3.22.13** Each chapter has a page of its own, showing its title and summary under the recording's cover, with the recording's tabs beside them — Scripture, Notes and Transcript — each scoped to that chapter's span. It is the recording page read through one theme, and it offers a route back to the recording it came from.
- ✅ **3.22.14** Scoped means: a note (3.12) belongs to the chapter its timestamp falls in; a scripture reference belongs to the chapter its anchor falls in (3.7.10), shown with the moment it is cited at (3.7.12); the transcript shows that chapter's lines and stops at its boundaries. Nothing appears under two chapters, and nothing scoped falls outside every one — which is 3.22.2 doing its work. A passage cited in two chapters is two references, one in each (3.7.11), which is that rule kept rather than broken.
- ✅ **3.22.15** A member writing a note from a chapter page anchors it to the playback position, exactly as everywhere else (3.12.1). A chapter is a lens over member content, never its owner — which is why moving a boundary or regenerating the list can never orphan a note.

*While listening*

- ✅ **3.22.16** The docked transport (3.2.14) names the recording playing and, beneath it, the chapter currently playing, beside the cover. A recording with no chapters shows the series name on that second line, which is what it held before.
- ✅ **3.22.17** The progress track marks every chapter boundary, distinguishable from the note markers already on it (3.12.12): chapters divide the track, notes sit on it.
- 📝 **3.22.18** Scrubbing the track (3.2.9) names the chapter under the thumb alongside the position, so a member dragging toward a part of the teaching sees what they are dragging into rather than a timecode alone. Where a pointer can hover, hovering shows the same thing. *Built and then withdrawn by the operator: the chapter is named on the transport’s second line (3.22.16) and in that one place, so the position label stays a bare timecode.*
- ✅ **3.22.19** The expanded now-playing view (3.2.15) names the chapter playing on the same footing as the recording.

## 4. Data & metadata definitions

*What data exists in the product and who owns each field. Conceptual — this describes ownership and provenance, not storage.*

### 4.1 User account

| Field                    | Set by                 | Notes                                                                     |
| :----------------------- | :--------------------- | :------------------------------------------------------------------------ |
| Email address            | User-set               | Given at registration, or at invitation; identity and login (3.1.1)       |
| Display name             | User-set               | Shown on public notes and SOS signals (3.1.12)                            |
| Avatar                   | User-set               | Optional                                                                  |
| Role                     | Admin-set              | Admin, Contributor or Member (3.1); Member on registration (3.1.16)       |
| Status                   | Admin-set              | Invited, active or deactivated; deactivation is reversible (3.1.7). A registered account is active from the moment it is created |
| Notification preferences | User-set               | Per event category (3.17.13)                                              |
| Preferred playback speed | User-set               | One of the six steps at 3.2.4, applied to every recording on every device |
| Password                 | User-set               | Held only as a hash; reset, never recovered (3.1.6, 3.1.13)               |
| Date joined              | Auto-set               | On registration, or on invitation acceptance                              |

### 4.2 Recording

| Field                | Set by                       | Notes                                                                                                                                                                 |
| :------------------- | :--------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title                | Admin-set                    | Confirmed at upload, correctable afterwards from the console row (3.2.16)                                                                                              |
| Description          | AI-suggested, admin-editable | 2–3 sentences from the transcript                                                                                                                                    |
| Tags                 | Admin-set                    | Added by hand from the shared taxonomy (4.7); never AI-suggested                                                                                                      |
| Scripture references | AI-suggested, admin-editable | Structured citations (3.7.3)                                                                                                                                          |
| Date recorded        | Admin-set                    | Primary sort key (3.3.1); set at upload and correctable afterwards, which moves the recording in every list that orders by it (3.2.16)                                 |
| Series               | Admin-set                    | Optional (3.3.9)                                                                                                                                                      |
| Duration             | Auto-derived                 | The end of the last transcript segment (3.5.2), which is also where the last chapter ends (3.22.2). Nothing inspects the audio file on upload, so an untranscribed recording has no length the product knows, no list shows a running time, and no progress is expressed as a percentage |
| Publication status   | Admin-set                    | Draft or published (3.2.2, 3.2.11)                                                                                                                                    |
| Original audio       | Auto-retained                | Unmodified upload, held in object storage that is never publicly addressable and reachable only through a signed URL (3.4.9, 3.2.13)                                  |
| Processed audio      | Auto-generated               | The playback rendition of 3.4.12, streamed in preference to the original (3.4.13); a recording without one streams the original |
| Sound profile version | Auto-set                    | Which version of the profile (4.20) produced the rendition, written in the same statement as the rendition's key (3.4.7). Null for a recording with no rendition, and for one made before the profile existed — never defaulted to 1, because that would be a claim about bytes nobody made                                                                                               |

### 4.3 Series

| Field                       | Set by          | Notes                                                                                        |
| :-------------------------- | :-------------- | :------------------------------------------------------------------------------------------- |
| Title                       | Admin-set       | Also the podcast feed title (3.20.10)                                                        |
| Description                 | Admin-written   | Series themes and goals                                                                      |
| Cover artwork               | Admin-uploaded  | Series poster and podcast artwork (3.3.3)                                                    |
| Tags                        | Admin-set       | Added by hand from the shared taxonomy (4.7); the series' own, independent of its recordings' |
| Date range                  | Auto-calculated | Earliest to latest recording the reader may see                                              |
| Recording count             | Auto-calculated | Over the recordings the reader may see, so a member counts published recordings only (3.3.5) |
| External publication status | Auto-tracked    | Per platform (3.20.7)                                                                        |

### 4.4 Transcript

| Field             | Set by                            | Notes                                                                            |
| :---------------- | :-------------------------------- | :------------------------------------------------------------------------------- |
| Source recording  | Auto-set                          | One transcript per recording                                                     |
| Segments          | Auto-generated                    | Each with start and end timestamps (3.5.2)                                       |
| Text              | Auto-generated, admin-correctable | 3.5.5                                                                            |
| Language          | Pinned                            | English, recorded on the transcript rather than detected (3.5.7)                 |
| Speaker           | Auto-generated                    | The provider's anonymous index, per segment, nullable and never editable (3.5.9) |
| Corrected by / at | Auto-set                          | Recorded per segment when a human changes it (3.5.5)                             |
| Confidence        | Auto-generated                    | Drives the flag at 3.5.8                                                         |

### 4.5 AI summary

| Field               | Set by                       | Notes                                                                          |
| :------------------ | :--------------------------- | :----------------------------------------------------------------------------- |
| Source recording    | Auto-set                     | One summary per recording                                                      |
| Text                | AI-generated, admin-editable | Plain text with line breaks (3.6.8)                                            |
| Status              | Admin-set                    | Draft or published (3.6.2, 3.6.12)                                             |
| Date generated      | Auto-set                     | Reset on regeneration                                                          |
| Generated by        | Auto-set                     | Which model, which model version and which prompt version produced it (4.17.5) |
| Regeneration prompt | Admin-set                    | Optional steer, retained with the draft it produced (3.6.9)                    |

### 4.6 Scripture reference

| Field                      | Set by                       | Notes                                                                     |
| :------------------------- | :--------------------------- | :------------------------------------------------------------------------ |
| Book, chapter, verse range | AI-suggested, admin-editable | Structured, not free text (3.7.3)                                         |
| Source recording           | Auto-set                     | Which teaching cites it                                                   |
| Anchor                     | AI-suggested, admin-editable | Where in the recording the passage is cited; optional (3.7.10). What scopes a citation to a chapter (3.22.14) and what its timestamp plays from (3.7.12). A teaching holds a passage once per anchor, and once with none (3.7.11) |
| Origin                     | Auto-set                     | Whether the machine proposed this reference or an admin added it (4.17.5) |
| Edited by admin            | Auto-set                     | Whether an admin changed it before approving (4.17.5)                     |

A reference carries no status of its own. Suggested-versus-accepted is the state of the review item that holds the draft (4.17.6): a reference exists only once an admin has approved the list it belongs to, so a status field here would be a second answer to a question the review item already answers.

### ✅ 4.7 Tag

| Field      | Set by    | Notes                                                                                                                                                                            |
| :--------- | :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name       | Admin-set | Lowercase, whitespace trimmed and collapsed, at most 40 characters, unique across the taxonomy (3.3.14). Created ahead of use on the Tags panel (3.19.15) or by typing it onto an item. Renaming renames it everywhere it is applied |
| Applied to | Admin-set | Recordings and series today (3.3.11), typed straight onto the item's console row or picked from the existing tags; videos (4.8) when they arrive. AI never suggests or applies a tag                                                |

- Tags form a single shared taxonomy: a tag used on a recording is the same tag used on a series, and will be the same tag used on a video.
- A tag has no publication state of its own. It is visible to a member exactly when the recording or series it is on is (3.3.13); a tag applied only to unpublished teachings is not visible to members anywhere.
- Deleting a tag removes it from every recording and series it was on and changes nothing else about them (3.3.12).
- Tags are a foundation for cross-referencing (3.9.3) and search (3.10.4).

### 4.8 Video

| Field              | Set by                                   | Notes                                       |
| :----------------- | :--------------------------------------- | :------------------------------------------ |
| Title              | Admin-set                                | Can differ from the parent recording title  |
| Description        | Admin-written                            | Short context for the video                 |
| Tags               | Inherited from parent, admin-overridable | 3.11.5.4                                    |
| Video type         | Admin-set                                | Reel or summary video (3.11.1)              |
| Parent recording   | Auto-set                                 | The source teaching                         |
| Style preset       | Admin-set                                | 3.11.2                                      |
| Audio layer        | Admin-set                                | Original or AI voiceover (3.11.4.4)         |
| Duration           | Auto-extracted                           | On generation                               |
| Publication status | Admin-set                                | Internal and per external platform (3.20.7) |

### 4.9 Mind map

| Field                   | Set by                                               | Notes                                         |
| :---------------------- | :--------------------------------------------------- | :-------------------------------------------- |
| Source                  | Auto-set                                             | Parent recording or video                     |
| Kind                    | Auto-set                                             | Recording map (3.8.1) or personal map (3.8.5) |
| Generated by            | Auto-set                                             | Determines visibility                         |
| Date generated          | Auto-set                                             | Sort key in the personal library (3.8.8)      |
| Nodes and relationships | AI-generated; admin-editable for recording maps only | 3.8.2, 3.8.11                                 |
| Share link              | User-set                                             | Personal maps only, reversible (3.8.13)       |

Mind maps carry no title: the source recording or video title labels them in the library.

### 4.10 Timestamp note

| Field       | Set by               | Notes                                                             |
| :---------- | :------------------- | :---------------------------------------------------------------- |
| Recording   | Auto-set             | Which teaching the note belongs to                                |
| Timestamp   | Auto-set             | Playback position at creation (3.12.1)                            |
| Author      | Auto-set             | The member who wrote it                                           |
| Text        | User-set             | Plain text, 1,000 characters (3.12.5); may be empty with images    |
| Images      | User-set             | Up to three, each with an optional description (3.12.22, 3.12.25) |
| Visibility  | User-set at creation | Public or private (3.12.4)                                        |
| Parent note | Auto-set             | Present on replies only, one level (3.12.7)                       |
| Reactions   | User-set             | One per member per note (3.12.14)                                 |
| Pinned      | Admin-set            | Any number per recording; a note is pinned at most once (3.12.15) |
| Status      | Auto-set             | Active or deleted                                                 |

### 4.11 Questionnaire & response

| Field           | Set by        | Notes                                                         |
| :-------------- | :------------ | :------------------------------------------------------------ |
| Recording       | Admin-set     | One questionnaire per recording (3.13.1)                      |
| Questions       | Admin-written | Open reflection, multiple choice or scripture prompt (3.13.4) |
| Response        | User-set      | Private to the member (3.13.8)                                |
| Response status | Auto-set      | In progress or complete (3.13.7)                              |
| Last updated    | Auto-set      | Responses remain editable (3.13.9)                            |

### 4.12 Flow tracker session

| Field               | Set by         | Notes                                                                      |
| :------------------ | :------------- | :------------------------------------------------------------------------- |
| Member              | Auto-set       | Strictly private (3.14.8)                                                  |
| Divergence point    | User-set       | The teaching they fell behind at (3.14.2)                                  |
| Questions presented | Auto-assembled | One per chapter in range, snapshotted as asked (3.14.3, 3.14.10)           |
| Responses           | User-set       | Five-point scale, never scored (3.14.6, 3.14.9)                            |
| Recommendations     | Auto-generated | Gap chapters plus related chapters, recording and timestamp links (3.14.7) |
| Done marks          | User-set       | Per reading-list row (3.14.9)                                              |
| Session status      | Auto-set       | In progress, complete or abandoned (3.14.10)                               |

### 4.13 Flow tracker question

| Field     | Set by                 | Notes                                                              |
| :-------- | :--------------------- | :----------------------------------------------------------------- |
| Scope     | Auto-set or Admin-set  | A chapter (or a chapterless recording), or a tag (3.14.4, 3.14.11) |
| Text      | AI-generated, editable | Written from the chapter's title and summary; admin edits in place |
| Lifecycle | Auto-set               | Follows its chapter: regenerated with it (3.14.12)                 |

### 4.14 Highlight entry

| Field       | Set by   | Notes                                           |
| :---------- | :------- | :---------------------------------------------- |
| Member      | Auto-set | Private to them (3.15.9)                        |
| Target      | User-set | Recording, segment or own note (3.15.1–3.15.3) |
| Timestamp   | Auto-set | Present for segment and note entries            |
| Date pinned | Auto-set | Shown in the playlist (3.15.6)                  |

### 4.15 SOS signal

| Field                    | Set by              | Notes                                     |
| :----------------------- | :------------------ | :---------------------------------------- |
| Author                   | Auto-set            | Shown as "Anonymous" when raised so (3.16.13) |
| Urgency                  | User-set            | Red, orange, yellow or green (3.16.1)     |
| Description              | User-set            | Short free text (3.16.2)                  |
| Raised at                | Auto-set            | Sort key (3.16.4)                         |
| Praying acknowledgements | User-set            | One per member (3.16.5)                   |
| Replies                  | User-set            | Visible to all members (3.16.6)           |
| Status                   | Author or admin-set | Open, closed or removed (3.16.8–3.16.11) |
| Closing note             | Author-set          | Optional (3.16.8)                         |

### 🔨 4.16 Notification

| Field              | Set by       | Notes                                                                                   |
| :----------------- | :----------- | :-------------------------------------------------------------------------------------- |
| Event type         | Auto-set     | One of 3.17.4–3.17.12, 3.17.16–3.17.17                                                  |
| Recipient          | Auto-derived | From the event's audience; one notification per recipient                               |
| Title and body     | Auto-set     | The sentence the centre lists, fixed at the moment of the event — a reply's excerpt stays what was written even if the reply is later edited or removed. For an announcement, what the admin typed |
| Source item        | Auto-set     | What to open when selected (3.17.3); nothing, for an admin announcement                 |
| Actor              | Auto-set     | Who caused it, where somebody did — the replier, the reactor, the sending admin         |
| Read state         | User-set     | Set once by the recipient, drives the unread count                                      |
| Delivered channels | Auto-set     | Push, in-app, or both per preferences (3.17.13). In-app only today                      |

An announcement (3.17.9, 3.17.17) is kept once as a record of the send — kind, title, message, the release note it opens (3.17.18), who sent it, when, and how many accounts it reached — with one notification per recipient hanging off it.

### 🔨 4.17 Metadata population workflow

- 🔨 **4.17.1** On upload, AI processes the transcript and suggests description and scripture references. Tags are not AI-suggested: an admin adds them by hand (4.7).
- ✅ **4.17.2** The admin sees suggestions pre-filled in the review form and can accept, edit or discard each field individually.
- ✅ **4.17.3** Nothing publishes automatically. An admin must confirm before a recording goes live (3.2.2, 3.21.2.2).
- 📝 **4.17.4** Back-catalogue batches follow the bulk review path defined at 3.21.3.4.
- ✅ **4.17.5** Every AI-suggested field records that it was AI-suggested and whether an admin changed it, alongside the model, model version and prompt version that produced it and any steering prompt used (3.6.14).
- ✅ **4.17.6** Every AI artefact awaiting review is the same kind of item, distinguished by what kind of artefact it holds. Summary, description, scripture references and the mind map (3.8.1) are the four kinds today; video scripts become a further kind of the same item rather than a queue of its own, which is what keeps 3.19.2 one queue and one review form however many artefacts the pipeline learns to produce. The form renders each by the *shape* of its field — a paragraph, a list, a tree — never by which artefact it is.

### 4.18 Pipeline job

*One row per run of one automated step, and the record the pipeline status view (3.19.4) reads.*

| Field                         | Set by   | Notes                                                                                                           |
| :---------------------------- | :------- | :-------------------------------------------------------------------------------------------------------------- |
| Recording                     | Auto-set | Which teaching the step belongs to                                                                              |
| Step                          | Auto-set | Which stage of the pipeline (3.21.1)                                                                            |
| Status                        | Auto-set | Pending, running, succeeded or failed. There is no retrying state, because nothing retries by itself (3.21.2.5) |
| Attempt                       | Auto-set | Which run of that step this is. Every run is its own record; earlier ones are kept                              |
| Error                         | Auto-set | Why the latest attempt failed, shown on the pipeline view (3.19.4)                                              |
| Enqueued / started / finished | Auto-set | The three timestamps the pipeline view reads                                                                    |
| Provider metadata             | Auto-set | Model, billed quantity, spend and the provider's request id (3.19.13)                                           |
| Correlation id                | Auto-set | Ties the job back to the request that caused it (§6, Auditability)                                             |

### 4.19 Chapter

| Field            | Set by                       | Notes                                                                                                        |
| :--------------- | :--------------------------- | :----------------------------------------------------------------------------------------------------------- |
| Source recording | Auto-set                     | Which teaching this chapter divides                                                                          |
| Position         | Auto-set                     | Order within the recording, and the number the list shows (3.22.10)                                          |
| Start            | AI-generated, admin-editable | Offset from the beginning of the recording, always on a transcript segment boundary (3.22.5)                 |
| End              | Not stored                   | The next chapter's start, and for the last chapter the end of the transcript. A gap or an overlap is not representable (3.22.2) |
| Title            | AI-generated, admin-editable | 3.22.3                                                                                                       |
| Summary          | AI-generated, admin-editable | One to three sentences, plain text                                                                           |
| Generated by     | Auto-set                     | Which model, which model version and which prompt version produced the list (4.17.5)                         |
| Edited by admin  | Auto-set                     | Whether a human changed this chapter's title, summary or start (4.17.5)                                      |

A chapter carries no publication status of its own, for the reason 3.22.6 gives: it becomes visible with the recording that carries it, so a status here would be a second answer to a question the recording's own publication status (4.2) already answers. Nor does a chapter own any member content — a note or a citation belongs to it by where it sits, never by a pointer (3.22.15).

### ✅ 4.20 Sound profile

*One row per version of the profile every recording is processed under (3.4.5), and the record a recording's version pointer (4.2) refers to.*

| Field                | Set by     | Notes                                                                                                                                                          |
| :------------------- | :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version              | Auto-set   | 1 for the seeded default, one higher for each save. Unique, computed inside the insert so two admins saving at once cannot both take the same number             |
| Noise reduction (dB) | Admin-set  | 0–30, whole numbers (3.4.2). Held by the database as well as the form                                                                                          |
| Voice clarity (dB)   | Admin-set  | 0–6, whole numbers (3.4.3)                                                                                                                                     |
| Loudness target (LUFS) | Admin-set | −24 to −12, whole numbers (3.4.4). True peak and loudness range are constants of the product, not fields                                                     |
| Note                 | Admin-set  | Optional, at most 200 characters — why this version, shown beside it on the panel (3.19.17)                                                                    |
| Saved by / saved at  | Auto-set   | Null author for the seeded version and for an account since removed                                                                                            |

A version is never edited or deleted: saving is appending, so the number on every recording keeps meaning what it meant (3.4.7). The version in force is the highest one, a fact of the table rather than a flag two writers could disagree about.

### ✅ 4.21 Release note

*One row per post an admin has written to say what is new (3.17.19).*

| Field                     | Set by    | Notes                                                                                                                                              |
| :------------------------ | :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title                     | Admin-set | Required, at most 120 characters                                                                                                                   |
| Body                      | Admin-set | A rich-text document — a tree of a fixed set of node types, never markup. A picture is stored as its upload key and signed into a URL on each read |
| Written by                | Auto-set  | Null for an account since removed — the post survives its author                                                                                   |
| Published at / updated at | Auto-set  | Published at is when the post was first saved; updated at moves with every edit                                                                    |

A new-release announcement (4.16) may point at one release note. Deleting the post clears that pointer and moves the notifications that opened it to the release notes list.

## 5. Platform & distribution

### 🔨 5.1 Progressive Web App

| #     |    | Capability         | Requirement                                                                             | Notes                                                        |
| :---- | :- | :----------------- | :-------------------------------------------------------------------------------------- | :----------------------------------------------------------- |
| 5.1.1 | 📝 | Installable        | Add to home screen on iOS and Android                                                   | Behaves as an app once installed                             |
| 5.1.2 | 📝 | Offline support    | Downloaded recordings and their attached content available with no connectivity         | Full requirements at 3.18                                    |
| 5.1.3 | 📝 | Background audio   | Playback continues when backgrounded or the device is locked, with lock-screen controls | Critical for mobile listening (3.2.6)                        |
| 5.1.4 | 📝 | Push notifications | Device-level delivery when the app is closed                                            | Event model at 3.17                                          |
| 5.1.5 | 🔨 | Responsive design  | Usable on phone, tablet and desktop from one codebase                                   | Admin work is desktop-weighted; member use is phone-weighted |
| 5.1.6 | 🔨 | Media handling     | Large audio upload, streaming playback, video playback                                  | 3.2, 3.11                                                    |
| 5.1.7 | 📝 | Local storage      | Downloaded media and pending offline writes held on device                              | 3.18.11, 3.18.14                                             |

### 🔨 5.2 App store distribution

*The product remains a single PWA codebase. The app stores are a distribution channel for it, not a second platform — there is no separate native application.*

- 📝 **5.2.1** The PWA is packaged and listed in the Apple App Store and Google Play, so members can find and install it the way they install any other app.
- 🔨 **5.2.2** Store builds and the browser-delivered PWA serve the same product from the same codebase. A feature never exists in one and not the other.
- 📝 **5.2.3** Store listings carry the product's name, icon, screenshots, description and category, and a privacy policy covering the data described in section 4.
- 📝 **5.2.4** Content updates and feature releases reach members through the web layer without requiring a store review cycle for every change.
- 📝 **5.2.5** Push notifications (3.17.1) function in the store-distributed builds as well as in the browser PWA.
- 📝 **5.2.6** Both stores require in-app account deletion of any app that offers account creation, which is what makes 3.1.8 a compliance requirement rather than a convenience.
- ✅ **5.2.7** The product involves no payments, subscriptions or in-app purchases, so neither store's commerce rules apply to it.
- 📝 **5.2.8** Age rating and content declarations reflect the product's religious content and its member-generated notes and SOS messages.

### 🔨 5.3 External content platforms

*How each external channel behaves. The admin-facing publishing capability is specified at 3.20.*

- 📝 **5.3.1** **Spotify.** Teaching series are distributed as podcasts: a series maps to a feed, a recording maps to an episode. The feed draws its title, description and artwork from series metadata (4.3), and episodes carry the processed audio (3.4.10) with the recording's title, description and date. Series metadata is podcast-shaped from creation (3.3.7).
- 📝 **5.3.2** Series cover artwork must satisfy podcast artwork requirements — square, high resolution — which constrains what an admin uploads at 3.3.3.
- 📝 **5.3.3** **Instagram, TikTok and LinkedIn.** Generated reels (3.11.1.1) are published as short-form video. Each platform imposes its own duration limits, aspect ratio and caption conventions, which is what makes the per-platform publishing choices at 3.20.5 necessary.
- 📝 **5.3.4** Video style presets (3.11.2) are defined so that generated output meets the aspect ratio and duration expectations of the target platforms rather than being reformatted afterwards.
- ✅ **5.3.5** Every external platform is publish-only. No comments, followers or engagement data are pulled back into the product.
- 📝 **5.3.6** Spotify is reached by polling, not by pushing: it reads the feed on its own schedule and offers no API to publish or confirm a single episode. So the product knows only two things about an episode — that it is in the feed, and when Spotify last read that feed — and 3.20.6 and 3.20.7 promise nothing more than those two. The three social platforms are the opposite and are tracked per item.

## 6. Non-functional requirements

| #    |    | Category            | Requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| :--- | :- | :------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1  | 🔨 | Scalability         | Supports 100 members at launch and scales to 1,000+ without re-architecture. Content volume grows unbounded: weekly additions plus the full back catalogue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 6.2  | 🔨 | Performance         | Audio streaming begins within 2 seconds of pressing play. Search returns results within 2 seconds. Video plays smoothly at target resolutions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 6.3  | ✅ | Processing latency  | The automated pipeline (3.21.2.1) completes within a few hours of upload, so a recording uploaded after a session is reviewable the same day.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 6.4  | ✅ | Storage             | Permanent retention of original and processed audio, transcripts, generated videos, mind maps, notes and all member-generated content. Nothing expires.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 6.5  | 📝 | Availability        | Downloaded content remains fully usable during any outage. Degradation is graceful: a failure in AI generation or external publishing never blocks listening.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 6.6  | ✅ | Security            | Authentication required for all content. Role-based access enforced server-side. Media storage is not publicly addressable. Every authorisation decision is evaluated in one place, against an actor, an action and a resource, and denies by default — a capability nobody wrote a rule for is refused rather than permitted. The unauthenticated surface is an enumerated list of routes rather than a convention, and no entry on it returns content. Passwords are held only as hashes; sessions are server-side and revocable on the spot; media is reached only through short-lived signed URLs issued after the authorisation check has already passed. |
| 6.7  | 🔨 | Privacy             | Private member content — private notes, personal mind maps, questionnaire responses, Flow Tracker sessions, Highlights — is never visible to other members or to admins, and never surfaces in another member's search results (3.10.9).                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 6.8  | 📝 | Audio quality       | One consistent sound profile across the entire library, with output suitable for both in-app playback and podcast distribution.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 6.9  | 📝 | Offline capability  | Offline is a first-class mode, not a fallback. Members can complete a full listening session with no connectivity and sync cleanly on return.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 6.10 | ✅ | API-first           | The product's capabilities are exposed through an API layer rather than being embedded in the interface, so store-packaged builds, the browser PWA and external publishing all work against the same contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 6.11 | 🔨 | Content integrity   | AI-generated content accurately reflects the teaching it derives from. Every AI output passes an admin review gate before any member sees it (4.17.3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 6.12 | 🔨 | Auditability        | External publishes (3.20.8) and admin actions on member content (3.12.10, 3.16.11) are logged with actor and timestamp. Every request and every pipeline job carries one correlation id through the application, the worker and the logs, so a single action is followable end to end across both processes.                                                                                                                                                                                                                                                                                                                                                    |
| 6.13 | ✅ | Operability         | The product answers a health check that reflects a real database round-trip and is readable without a session, so monitoring never needs a credential. Both processes are supervised, start on boot and restart on failure. Logs are structured and carry the correlation id of the request or job that produced them.                                                                                                                                                                                                                                                                                                                                          |
| 6.14 | ✅ | Durability          | The database is backed up nightly with continuous write-ahead archiving to object storage held separately from the media bucket, and a restore is proven by drill rather than assumed. An unverified backup is not a backup.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 6.15 | ✅ | Cost accountability | Every provider call records what it spent — model, billed quantity, cost and the provider's request id — against the job that made it, so running cost is measured rather than estimated. A single switch puts every external provider into a local mock, so no development or test run can reach a paid one by accident.                                                                                                                                                                                                                                                                                                                                     |
| 6.16 | 🔨 | Accessibility       | Text is legible at increased system font sizes, controls are reachable by keyboard on desktop, and media controls carry accessible labels.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## 7. Technical feasibility & high-level approach

*This section exists to show the product above can be built and to sketch how. It deliberately stops short of designing it.*

**How it works, in outline.** A recording enters the system through an upload from an admin or contributor and lands in durable media storage. From there an asynchronous processing chain runs: clean and normalise the audio, transcribe it into timestamped segments, then fan out to the derived artefacts — summary, scripture references, mind map — each produced as a draft. Segment text is additionally turned into a semantic representation that supports both similarity matching between teachings and meaning-based search. Everything generated waits at an admin review gate; only on approval does content become member-visible. Members reach the product through a web application that also serves as an installable PWA, packaged for the two app stores from the same codebase. That application talks to a backend API which owns access control, playback progress, notes, questionnaires and every other piece of member state, and pushes events out through a notification service. Offline works because the client keeps its own copy of downloaded media and any writes made while disconnected, reconciling with the server when connectivity returns. Video generation and external publishing run as their own asynchronous jobs, triggered by an admin and reported back through the same notification path.

### 7.1 What makes it possible

- **7.1.1** Speech-to-text with word- or segment-level timestamps — the single capability everything downstream depends on (3.5). **Deepgram**'s pre-recorded API on the English Nova-3 model is what fills it today, behind a one-file adapter, with the provider handed a short-lived signed location to fetch the audio from rather than the bytes themselves.
- **7.1.2** A general-purpose language model for summarisation, scripture identification, mind map extraction and video script assembly (3.6, 3.7, 3.8, 3.11.3.1). **MiniMax M3**, over its Anthropic-compatible endpoint, fills it today behind the same shape of adapter; structured output is taken as a forced tool call, and a model that answers in prose instead fails the step visibly rather than writing something nobody asked for. A second adapter, for OpenAI's GPT-6.2 Sol, sits behind the same port and is chosen by deployment configuration rather than by code; switching to it sends transcripts to a different processor, which is a change to what the privacy policy says (5.2.3) before it is a change to a setting.
- **7.1.3** Semantic similarity over text segments, which is what makes cross-referencing (3.9) and meaning-based search (3.10) the same underlying capability rather than two separate builds.
- **7.1.4** Generative video with text-to-speech, for reels and summary videos (3.11).
- **7.1.5** Audio processing capable of noise reduction, clarity enhancement and loudness normalisation as a repeatable profile (3.4).
- **7.1.6** Transactional email delivery, for the two flows that cannot complete without it: invitation (3.1.3) and password reset (3.1.6). **Resend**, sent over SMTP so the provider is configuration rather than code. It is named here because the choice is settled and consequence-free: no notification in 3.17 uses email — both channels there are push (3.17.1) and in-app (3.17.2) — so email volume never grows with content or activity, only with new accounts. Dozens of messages a month at 100 members and at 1,000, which sits inside Resend's free tier at both ends.
- **7.1.7** Web platform capabilities the PWA leans on directly: service workers and local storage for offline (3.18), background audio with lock-screen controls (3.2.6), and web push (3.17.1).
- **7.1.8** External dependencies outside our control: Spotify's podcast ingestion, the Instagram, TikTok and LinkedIn publishing APIs (3.20), a source of Bible verse text (3.7.4), and the Apple and Google app store review processes (5.2).

### 7.2 Hard parts & unknowns

- **7.2.1** **App store acceptance.** Apple applies a minimum-functionality standard to web-wrapped applications. Rejection would not affect the product itself but would remove a distribution channel the product currently assumes, so 5.2 carries real risk.
- **7.2.2** **Push notifications across delivery routes.** Web push on iOS behaves differently from push in a store-packaged build, and the two may not be reachable through one mechanism. If they are not, 3.17.1 costs more than it appears to.
- **7.2.3** **Generative video quality, cost and turnaround.** This is the least proven capability in the product. If output quality or per-video cost disappoints, 3.11 changes shape — the feature survives but the workflow around it may need to lean far harder on manual selection.
- **7.2.4** **Offline storage limits on mobile.** Browser-managed storage can be evicted under pressure and is capped on iOS. "Download all" for a long series (3.18.6) may collide with that ceiling. **Answered for the browser route**: the download is refused before it starts rather than failing partway, against what the device reports free (3.18.17). Store builds hold downloads where the OS will not evict them (project tdd 4.3), so the risk is the browser's alone.
- **7.2.5** **Bible text licensing.** Displaying full verse text (3.7.4) is a licensing question, not a technical one, and it differs sharply by translation. **Answered for the translation the product runs on**: a free-use source and one configured translation (3.7.9), with verses rendered inline. It re-opens only if the ministry wants a translation that is not free to use — most of the well-known ones are not — which would be a licensing negotiation before it is a code change.
- **7.2.6** **Cross-referencing cold start.** Similarity between teachings (3.9) is only as useful as the library is large. Early on it will surface little, and the feature will look weaker than it is until the back catalogue is processed (3.21.3).
- **7.2.7** **Transcription accuracy on ministry-specific language.** Names, places and theological terminology are where speech-to-text degrades, and every downstream artefact inherits that error. The admin correction path (3.5.5) is a genuine requirement, not a convenience.
- **7.2.8** **Cost at back-catalogue scale.** Running years of recordings through transcription, summarisation and embedding is a one-off cost concentrated in a short window (3.21.3.3), and needs to be sized before committing.

### 7.3 Since settled, and recorded here because the product now runs on them

- **7.3.1** Speech-to-text is Deepgram Nova-3 and drafting is MiniMax M3, both named above; transactional email is Resend over SMTP. Media is held in S3-compatible object storage that is never publicly addressable, written by the browser under a presigned upload grant and read only through a short-lived signed URL. The application, its API and the job orchestration are one codebase plus a single worker process, and the job ledger is itself the queue — there is no broker, which is what makes enqueueing a step transactional with the write that caused it and makes the status view at 3.19.4 one query rather than a log read. Persistence is a single PostgreSQL database with pgvector installed but not yet enabled, so cross-referencing and search (3.9, 3.10) can be built on the datastore that already holds the content and its access rules. Each of these sits behind a narrow adapter, which is what keeps replacing one of them a one-file change rather than a re-architecture.

### 7.4 Settled since, and recorded in the TDD rather than here

- **7.4.1** Four things this section once left open now have decisions: the PWA is packaged for both stores with Capacitor (project tdd 4.3), search needs no infrastructure beyond the datastore above (project tdd 4.4, 4.5), offline synchronisation resolves conflicts per entity (project tdd 5.3), and embeddings are 1536-dimensional (project tdd 4.4).

### 7.5 Deliberately deferred, with a home

- **7.5.1** Which embedding, video and text-to-speech providers are used is decided in the scope that first needs one, against measured output rather than in advance — project tdd 4.10 and 4.11 say why that deferral is cheap, and each provider sits behind an adapter narrow enough that choosing wrongly costs one file.
- **7.5.2** Whether the podcast feed carries chapter markers (5.3.1) is decided in the scope that next touches external distribution. The feed format supports them and the product now holds the data (3.22), so it is a change to the feed generator and to nothing else — which is exactly why it can wait.
