# Game UI: menus, HUD, settings, accessibility

Each practice names its dated source in [research.md](research.md). This mode covers the interface around and over play: menus, HUD, inventory, settings, onboarding text. Game feel (controls, camera, juice, difficulty) is dev-game's.

- **Two goals:** usability (the player can read and operate it) and engage-ability (it supports motivation, emotion and flow). A menu that is clear but drains the mood fails the second. [R-game-1]
- Spec per screen, flow or HUD section from the player's journey; each HUD element says what it shows, when, where on screen, and how it scales. [R-game-4]
- **Accessibility from the start, by tier:** the basic tier first (text size, contrast, subtitles, remapping, no colour-only cues), then intermediate and advanced as the scope allows. [R-game-3] [R-game-2]
- Use the Xbox Accessibility Guidelines as a design list and a test list (text, subtitles and captions, input, colour, audio cues, difficulty options), not as legal compliance. [R-game-2]
- Menus still meet the contract: every state per component, contrast pairs measured, all text in `copy.md`. [R-ui-10] [R-a11y-3]
- Controller and keyboard navigation for every menu, with focus always visible; touch targets follow the platform's sizes on mobile. [R-a11y-7] [R-plat-3]
