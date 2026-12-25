# LessonNest

**Better Preparation. Better Teaching. Better Learning.**

Created and developed by **abdulsalamdevhub**.

LessonNest is a Nigerian secondary-school teaching-resource platform for JSS1–JSS3 and SS1–SS3, designed for teachers and school management.

## Implemented

- Responsive public homepage, resource library, search and filters.
- Firebase Email/Password authentication and teacher profiles.
- Firebase custom-claim administrator access.
- Firestore-backed public resource catalogue and admin-only resource records.
- Administrator dashboard with teacher, draft, total and published resource counts.
- Resource upload, editing, draft/publish/unpublish workflow.
- Server-side Firebase ID-token verification for protected admin API actions.
- Server-generated Cloudinary signatures for new authenticated raw-file uploads.
- Admin resource research assistant using Google Books and Open Library catalogue APIs.
- Targeted search shortcuts for Nigerian curriculum and open-education sources.
- Administrator-only source review queue for saving external references.
- SEO metadata, sitemap and robots.txt starter files.

## Resource discovery and reuse

The research assistant helps administrators discover books and source references by class, subject, term and topic. Google Books free e-book results and Open Library catalogue records are **discovery references**, not a licence to reproduce or resell the material.

Before uploading or adapting an external work, verify the licence and the permissions it grants. LessonNest should prioritise original teaching materials and openly licensed resources whose terms allow the intended reuse. Record attribution and licence details where required.

## File security

New administrator uploads are signed on the server and use Cloudinary's authenticated delivery type. The full resource records, including file identifiers and delivery URLs, remain admin-only in Firestore. The public catalogue contains metadata only.

Files uploaded previously through the old unsigned upload preset are not made private retroactively. Replace those files with new secure uploads before publishing them again. Remove old public copies from Cloudinary after confirming they are no longer needed.

## Not yet enabled — do not accept paid orders yet

- Paystack checkout and server-side transaction verification.
- Purchase entitlements and buyer-specific access.
- Server-side authenticated download delivery.
- Secure PDF previews and school bulk purchasing.

Do not advertise paid downloads or accept payments until the complete payment-verification and private-download workflow has been implemented and tested.

## Environment variables

Frontend Firebase configuration (Vite variables are public browser configuration, not secrets):

- VITE_FIREBASE_API_KEY
- VITE_FIREBASE_AUTH_DOMAIN
- VITE_FIREBASE_PROJECT_ID
- VITE_FIREBASE_STORAGE_BUCKET
- VITE_FIREBASE_MESSAGING_SENDER_ID
- VITE_FIREBASE_APP_ID

Server-only Vercel secrets:

- FIREBASE_SERVICE_ACCOUNT_JSON
- CLOUDINARY_CLOUD_NAME
- CLOUDINARY_API_KEY
- CLOUDINARY_API_SECRET

Never add service-account JSON, Cloudinary API secrets, Paystack secret keys or other credentials to GitHub. Never prefix a server secret with VITE_.

## Run locally

~~~bash
npm install
npm run dev
~~~

Build:

~~~bash
npm run build
~~~

Deploy Firestore rules:

~~~bash
firebase deploy --only firestore:rules --project lessonnest-234
~~~


## Controlled open-textbook importer

The admin workspace includes an Open Textbook Library importer.

1. Search the Open Textbook Library catalogue by subject or topic.
2. Search results are limited to catalogue labels Attribution (CC BY), Attribution-ShareAlike (CC BY-SA), and No Rights Reserved (CC0), with a PDF format record.
3. The server re-fetches the individual catalogue record before each import and rejects licences outside this allowlist.
4. The importer looks for a PDF on the publisher's own HTTPS origin only. Cross-site file redirects are blocked, the PDF signature is checked, and files larger than 20 MB are rejected.
5. The unchanged PDF is uploaded server-to-server to Cloudinary as an authenticated raw asset.
6. A zero-priced draft is created with author, publisher, original source, catalogue record, licence label, attribution text and a SHA-256 file checksum.

### Required review before publishing

The catalogue identifies the licence category, but it does not always state the exact version or clear every third-party element. The administrator must open the publisher page and imported PDF, confirm the exact licence and attribution, and check any excluded third-party material.

The administrator must also compare the textbook contents with the selected Nigerian class, subject and term. The Open Textbook Library mainly catalogues higher-education textbooks, so imported books are marked as supplementary resources and are not automatically treated as NERDC-aligned schemes or lesson notes.

The admin resource list includes separate Confirm licence and Confirm curriculum actions. Each approval requires a specific review note. Publishing an imported OER is blocked until both checks are approved. OER items remain locked at ₦0 and are displayed with attribution, licence conditions and links to the original source. They must not be placed behind paid download restrictions.

Automatic import supports only the three allowlisted catalogue labels. Google Books and Open Library remain discovery references; free-to-view records from those services are not treated as permission to download or republish files.


## NERDC Curriculum Studio

The admin workspace includes a controlled curriculum workflow for Nigerian secondary teaching resources:

1. Discover class-level curriculum documents from the official NERDC revised-curriculum directories.
2. Import a direct official NERDC PDF URL for JSS1–JSS3 or SS1–SS3. The importer accepts only HTTPS links on approved NERDC domains, follows same-domain redirects, enforces a 20 MB limit, and checks the PDF signature.
3. Extract readable PDF text, page numbers, curriculum topic/outcome entries and textbook chapter headings. Image-only scanned PDFs are not OCR-processed in this version.
4. Match textbook chapter titles and excerpts with imported curriculum entries using transparent keyword overlap. Scores are suggestions, not semantic-AI judgments or official curriculum approval.
5. **Curriculum-first lesson-note drafts (v1):** an administrator selects an indexed topic from an approved curriculum record, sets term, week and lesson duration, and creates a private editable draft without importing or matching a textbook. The draft includes suggested objectives, prior-knowledge prompts, instructional materials, timed lesson-development stages, classwork, evaluation prompts, assignment, a source/page reference and a teacher review checklist.
6. **Optional supplementary textbook mapping:** imported open textbooks can still be extracted and mapped to curriculum entries. This is optional supporting material, not a prerequisite for creating a lesson note. A textbook match score is a keyword-based suggestion only.
7. Drafts are stored in the admin-only `teachingDrafts` collection and can be edited and saved in the existing studio. The curriculum-first v1 does not call an AI provider and does not automatically invent verified explanations, formulae, worked examples, evaluation answers or marking guides; those areas are explicitly left for teacher completion. PDF export and public publishing for curriculum-first notes are not included in v1.

Every draft requires teacher review for correct class/subject alignment, learning objectives, factual accuracy, timing, learner suitability and source references. Curriculum records and textbook extracts remain in admin-only Firestore collections. The imported NERDC PDF is retained as an internal alignment source; do not republish the PDF or reproduce substantial protected curriculum text without the necessary rights or permission. LessonNest does not claim NERDC endorsement.

### Curriculum and publishing safeguards

The curriculum catalogue labels the revised Basic Education curriculum (September 2025) and revised Senior Secondary curriculum (October 2025). The Ministry's 2026 implementation guidelines describe implementation by three-year cohorts beginning with JSS1 and SS1. Confirm the actual cohort, class, subject and document version for the school before accepting a match. A keyword score only indicates shared language; it is not proof that a chapter satisfies an official learning outcome. The admin must choose the correct curriculum entry and review the draft. Adapted open resources retain the source licence and attribution and cannot be sold as paid downloads.

NERDC revised curriculum sources:
- Basic Education: https://nerdc.gov.ng/content_manager/new_curriculum_home.html
- Senior Secondary: https://nerdc.gov.ng/content_manager/new_senior_curriculum_home.html

Use curriculum documents as internal alignment references. Do not present LessonNest as a NERDC-approved or endorsed publisher, and do not republish substantial verbatim curriculum text.
