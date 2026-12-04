// External pictures of the visual gate live in scripts/visual/external-images.cjs (tested with node:test
// in the lint job); gate specs get them through e2e/visual/fixtures.ts.
export { EXTERNAL_DIR, answerExternalImages, externalCopy, isExternalImage } from '../../scripts/visual/external-images.cjs';
