import type { JSX } from 'react';

// The pod's rounded-rectangle map, sampled at 44 × 44 for the circle and 84 × 44 for the selection lens.
// Keep the local PNGs literal: each filter scales its map in the control's bounding box.
export default function PasskeyGlassFilter(): JSX.Element {
  return (
    <svg
      data-glass-filters=""
      data-glass-refraction={/(?:Chrome|Chromium|Edg|OPR)\//.test(navigator.userAgent)}
      width="0"
      height="0"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <filter
          id="lg-optics"
          x="0"
          y="0"
          width="1"
          height="1"
          filterUnits="objectBoundingBox"
          primitiveUnits="objectBoundingBox"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href="data:image/png;base64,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"
            x="0"
            y="0"
            width="1"
            height="1"
            result="map"
            preserveAspectRatio="none"
          />
          <feDisplacementMap in="SourceGraphic" in2="map" scale={18 / 44} xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <filter
          id="lg-lens-optics"
          x="0"
          y="0"
          width="1"
          height="1"
          filterUnits="objectBoundingBox"
          primitiveUnits="objectBoundingBox"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href="data:image/png;base64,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"
            x="0"
            y="0"
            width="1"
            height="1"
            result="pixels"
            preserveAspectRatio="none"
          />
          <feComponentTransfer in="pixels" result="map">
            <feFuncR type="linear" intercept={-0.5 / 255} />
            <feFuncG type="linear" intercept={-0.5 / 255} />
          </feComponentTransfer>
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale={0.122475}
            xChannelSelector="R"
            yChannelSelector="G"
            result="r"
          />
          <feColorMatrix in="r" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale={0.147727}
            xChannelSelector="R"
            yChannelSelector="G"
            result="g"
          />
          <feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale={0.17298}
            xChannelSelector="R"
            yChannelSelector="G"
            result="b"
          />
          <feColorMatrix in="b" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue" />
          <feComposite in="red" in2="green" operator="arithmetic" k2="1" k3="1" result="rg" />
          <feComposite in="rg" in2="blue" operator="arithmetic" k2="1" k3="1" />
        </filter>
      </defs>
    </svg>
  );
}
