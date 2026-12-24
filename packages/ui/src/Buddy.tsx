export function Buddy({ size = 42 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className="sb-buddy"
      width={size}
      height={size}
      viewBox="0 0 56 56"
      fill="none"
    >
      <g transform="rotate(-6 28 28)" stroke="#231e44" strokeWidth="2.6" strokeLinejoin="round">
        <path d="M18 41 16 48Q16 52 22 51L28 45M39 41 41 48Q41 52 35 51L29 45" fill="#7259f5" />
        <path
          d="M12 10Q5 11 4 20L4 34Q5 44 15 45Q28 47 40 45Q51 44 51 34L51 21Q51 11 42 10Q27 8 12 10Z"
          fill="#8269FF"
        />
        <path
          d="M14 15Q9 16 9 22L9 32Q9 39 16 40H39Q46 39 46 32V22Q46 15 39 15Z"
          fill="#fff"
          strokeWidth="2.2"
        />
        <g stroke="none" fill="#241f42">
          <rect x="18" y="22" width="4.4" height="8.4" rx="2.2" />
          <rect x="33" y="22" width="4.4" height="8.4" rx="2.2" />
          <ellipse cx="16" cy="32" rx="3.1" ry="1.7" fill="#ffa799" />
          <ellipse cx="39" cy="32" rx="3.1" ry="1.7" fill="#ffa799" />
        </g>
        <path d="M24.4 30.7Q27.6 35 31 30.7" strokeWidth="2.1" strokeLinecap="round" />
      </g>
      <path
        d="M45 1.4Q46.5 9 53.9 10.4Q46.3 12 45 19.8Q43.4 12 36.5 10.4Q43.3 8.9 45 1.4Z"
        fill="#ffce56"
        stroke="#231e44"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
