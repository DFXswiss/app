import type { JSX } from 'react';
// The white DFX mark of the passkey wallet card. The gradient and clip ids carry a prefix so two logos on
// one page do not share the same ids.
export default function PasskeyDfxLogo({ className, idPrefix }: { className: string; idPrefix: string }): JSX.Element {
  const clip = `${idPrefix}_clip`;
  const p0 = `${idPrefix}_p0`;
  const p1 = `${idPrefix}_p1`;
  return (
    <svg
      className={className}
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 544 170"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g clipPath={`url(#${clip})`}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M61.5031 0H124.245C170.646 0 208.267 36.5427 208.267 84.0393C208.267 131.536 169.766 170.018 122.288 170.018H61.5031V135.504H114.046C141.825 135.504 164.541 112.789 164.541 85.009C164.541 57.2293 141.825 34.5136 114.046 34.5136H61.5031V0ZM266.25 31.5686V76.4973H338.294V108.066H266.25V170H226.906V0H355.389V31.5686H266.25ZM495.76 170L454.71 110.975L414.396 170H369.216L432.12 83.5365L372.395 0H417.072L456.182 55.1283L494.557 0H537.061L477.803 82.082L541.191 170H495.778H495.76Z"
          fill="white"
        />
        <path
          d="M86.1582 126.274C109.821 126.274 129.004 107.092 129.004 83.4287C129.004 59.7657 109.821 40.583 86.1582 40.583C62.4952 40.583 43.3126 59.7657 43.3126 83.4287C43.3126 107.092 62.4952 126.274 86.1582 126.274Z"
          fill={`url(#${p0})`}
        />
        <path
          d="M47.1374 132.146C73.1707 132.146 94.2748 111.042 94.2748 85.009C94.2748 58.9757 73.1707 37.8716 47.1374 37.8716C21.1041 37.8716 0 58.9757 0 85.009C0 111.042 21.1041 132.146 47.1374 132.146Z"
          fill={`url(#${p1})`}
        />
      </g>
      <defs>
        <linearGradient id={p0} x1="122.111" y1="64.6777" x2="45.9618" y2="103.949" gradientUnits="userSpaceOnUse">
          <stop offset="0.04" stopColor="#F5516C" />
          <stop offset="0.14" stopColor="#C74863" />
          <stop offset="0.31" stopColor="#853B57" />
          <stop offset="0.44" stopColor="#55324E" />
          <stop offset="0.55" stopColor="#382D49" />
          <stop offset="0.61" stopColor="#2D2B47" />
        </linearGradient>
        <linearGradient id={p1} x1="75.8868" y1="50.7468" x2="15.2815" y2="122.952" gradientUnits="userSpaceOnUse">
          <stop offset="0.2" stopColor="#F5516C" />
          <stop offset="1" stopColor="#6B3753" />
        </linearGradient>
        <clipPath id={clip}>
          <rect width="541.174" height="170" fill="white" />
        </clipPath>
      </defs>
    </svg>
  );
}
