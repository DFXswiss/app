import { createElement } from 'react';
import ReactDOM from 'react-dom/client';
import { DesignGallery } from '../components/design/gallery';

// Renders the gallery of the shared components (src/index.tsx says when).
export function showDesignGallery(): void {
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(createElement(DesignGallery));
}
