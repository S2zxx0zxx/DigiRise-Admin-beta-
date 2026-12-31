# DigiRise Growth Partner OS 2.0

Firebase-powered commission partner management system.

## Live URLs
- GitHub Pages: s2zxx0zxx.github.io/DigiRise-Admin-beta-
- Vercel: digi-rise-admin-beta.vercel.app

## NEW in OS 2.0 (Next-Gen Features)
| Feature | Where | File |
|---|---|---|
| F2 Follow-up Reminders | Partner Overview banner | js/digirise-nextgen.js |
| F9 Live Activity Feed | Partner Overview + Homepage ticker | js/digirise-nextgen.js |
| F4 Monthly Goals + Ring | Partner Overview | js/digirise-nextgen.js |
| F8 Smart Insights | Partner Overview | js/digirise-nextgen.js |
| F3 Monthly Report Card | Trophies tab + WhatsApp share | js/digirise-nextgen.js |
| F7 Referral System | Profile tab + Admin registration + auto bonus | digirise-nextgen.js + admin-nextgen.js |
| F10 Online Presence | Admin Partners table green dots | admin-nextgen.js |
| Calculator 2.0 | Slider + pace projection + share | js/digirise-nextgen.js |
| Mobile Bottom Nav | Partner, <560px, gold FAB | css/digirise-nextgen.css |

## Deploy
```
git add . && git commit -m "OS 2.0 next-gen features" && git push origin main
```
Historical OS 2.0 command above is retained for context only; do not push V3 directly to main. PR #3 must stay draft until release gates pass. No production deployment is authorized by a green unit or emulator job.

## IMPORTANT: Firebase Rules and V3 migration
The V3 candidate uses server-only Firebase database access. Both database.rules.json and security/database.v3.candidate.rules.json deny every client read/write. Do not restore the old broad authenticated grants. The owner reported applying lockdown to the legacy console; this is not independently verified. Legacy browser database functionality is expected to remain unavailable until controlled cutover. See docs/FINANCE-CUTOVER.md and .ai-brain.md. Do not deploy or enable V3 against live data before verified identity/MFA, staging, migration and mandatory release acceptance.

## Files
- index.html / partner.html / admin.html — 3 pages
- js/digirise-nextgen.js — NEW partner+home features
- js/admin-nextgen.js — NEW admin features  
- css/digirise-nextgen.css — NEW feature styles
- service-worker.js — cache bumped to v3

## Architecture
- **Frontend:** HTML5, Vanilla JavaScript (ES6+), Custom CSS3
- **Database:** Firebase Realtime Database
- **Authentication:** Custom Partner Code + Admin Secret Protocol

## Commission Structure
| Package Name | Package Value | Commission Rate | You Earn (Per Deal) |
| :--- | :--- | :--- | :--- |
| **Starter** | ₹8,000 | 10% | **₹800** |
| **Growth** | ₹25,000 | 10% | **₹2,500** |
| **Pro** | ₹35,000 | 15% | **₹5,250** |
| **Elite** | ₹75,000 | 15% | **₹11,250** |

---
<div align="center">
  <i>Engineered for Performance. Built for Growth.</i><br>
  <b>© DigiRise India</b>
</div>

## Nexto Premium OS visual refresh
Design source: DigiRise-India at a9830de7721ff41b4b01e33295c1975b9d234f12. All three HTML entry points use `css/nexto-premium.css`, DM Sans, shared light/dark semantic tokens, Nexto pills, consistent card surfaces, responsive dashboards and reduced-motion behavior. Legacy layout/visibility CSS and existing Firebase business handlers remain for compatibility. The UI regression workflow tests static contracts and isolated browser presentation; live authorization and real financial writes require separate authenticated acceptance. No new runtime framework or paid dependency.
