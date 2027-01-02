// Self-hosted Inter for the app, so no page of it loads a stylesheet or font from a third party.
// Imported here rather than in index.css, which the widget build shares: the widget copies no
// font files to /widget/ and keeps Google Fonts (Main.widget.tsx).
import '@fontsource-variable/inter';
import './index.css';
import { startInstallableApp } from './pwa/installable-app';
import reportWebVitals from './reportWebVitals';
import { startStandaloneApp } from './util/boot-standalone';

// The gallery of the shared components in place of the app, only for its test (e2e/design-components.spec.ts). The
// comparison with NODE_ENV is known to the build, which drops the branch and the gallery from every production bundle.
if (process.env.NODE_ENV === 'development' && '__dfxDesignGallery' in window) {
  import('./util/design-gallery').then(({ showDesignGallery }) => showDesignGallery());
} else {
  startStandaloneApp();
  startInstallableApp();
  reportWebVitals();
}
