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
