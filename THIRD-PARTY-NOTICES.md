# Nexto Premium OS design provenance
Source: https://github.com/S2zxx0zxx/DigiRise-India/tree/a9830de7721ff41b4b01e33295c1975b9d234f12/apps/website/components/templates/nexto
The Nexto CSS pill, card, eyebrow and arrow primitives are reused from globals.css; the semantic color palette and layout design are adapted from premium.css. Original upstream: https://github.com/abdulrahman-sde/kairo-ui/tree/78d5d624f3997e5feaa6c7cc6dc93b3622b63c2e/components/templates/nexto . DM Sans is SIL Open Font License 1.1 (https://github.com/google/fonts/tree/main/ofl/dmsans). No demo content or third-party photos copied.

MIT License

Copyright (c) 2026 kairoui.online (upstream website attribution)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## FinCoPilot workspace reference
Inspected owner repository S2zxx0zxx/FinCo-pilot at c5c47acef562f07cf66d4273c0c01f843a10879b: app-layout, desktop sidebar, mobile dock, color registry and typography. The new native DigiRise implementation is independently authored; no AGPL source modules, assets or financial logic copied. Geist/Inter system fallbacks are used; no font binary introduced.

Inter is loaded via Google Fonts in private workspace pages (SIL OFL 1.1); no binary copied. FinCo main.tsx imports Inter variable; the reference font stack also names Geist, which is not bundled by this patch.
