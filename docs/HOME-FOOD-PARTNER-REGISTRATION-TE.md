# Home Food & Handmade Food Partner Registration

The `/partner-register` page is designed for home-food makers and handmade-food sellers, not restaurant registrations.

## Registration fields
- Owner/maker name and home-food brand name
- Product category (sweets, snacks, pickles, bakery, handmade foods, etc.)
- Mobile, email, city/state and PIN code
- Optional product description and FSSAI registration/licence details
- Password with Show/Hide control

The registration data is submitted as Supabase Auth user metadata. Admin approval and the existing `sf_profiles` role assignment process remain required before partner product management becomes available.

## Before production
1. Configure Supabase email confirmation and redirect URLs for `/partner-login`.
2. Ensure the signup trigger creates `sf_profiles` records with the default role and that only an authorized Admin can approve/promote partner accounts.
3. Test the complete signup, email confirmation, approval, login, and product-management flow in a non-production environment.
4. Review applicable food-business/FSSAI requirements for each partner before approving product listings.

This page does not upload or verify licences/documents; it currently captures optional FSSAI text only. Add a secure document-upload and verification workflow if required by your business.
