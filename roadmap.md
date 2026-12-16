# OFFFEED development roadmap

## Brand registration

- [x] Create private, applicant-scoped upload storage and protected application records.
- [x] Build validated four-step account and brand application flow with uploads.
- [x] Submit applications for review and show the pending confirmation state.
- [x] Verify the registration experience and preview health.
- [x] Email each new brand application to offfeeed@gmail.com.
- [x] Require agreement to the 18% marketplace commission and record the agreement time.
- [x] Add expiring Gmail review links with approve/decline actions and applicant decision emails.
- [x] Add a saved Her/Him switch with distinct collections, editorial imagery, mood tags, and color themes across Home, Discover, Explore, and look details.
- [x] Add Her/Him audience selection to brand applications and persist it with approved brand data.
- [x] Build an approved-brand workspace with manual product listing and website/catalog import review.
- [ ] Build public storefronts for approved brands with audience-separated published products.
- [ ] Add relevant approved brand products to outfit pages under “Shop the Look.”
- [ ] Validate storefront visibility, product links, and Her/Him audience separation.

## AR Studio
- [x] Add the AR Studio route and navigation entry.
- [x] Add on-device MediaPipe face landmark tracking for live camera preview.
- [x] Add selectable stud, hoop, and drop earring overlays with gold, silver, and rose-gold finishes.
- [ ] Validate camera permissions, face tracking, and earring alignment on real iOS and Android devices.
- [ ] Replace illustrative overlays with brand-supplied, product-specific earring assets and calibration controls.

## Shadowfax staging checkout
- [ ] Confirm merged PR #52 checkout code is present and review the existing staging function.
- [ ] Deploy the existing `shadowfax-staging` function without changing its staging token or enabling COD.
- [ ] Verify serviceability and shipping quote wiring; do not create a real shipment.
- [ ] Verify post-payment booking wiring, apply only a missing migration if needed, and confirm webhook setup requirements.
- [ ] Publish only after merged checkout code is confirmed and the preview build succeeds.
