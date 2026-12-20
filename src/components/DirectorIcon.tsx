import React from 'react';

interface DirectorIconProps {
  className?: string;
}

export const DirectorIcon: React.FC<DirectorIconProps> = ({ className = 'w-8 h-8' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="64" height="64" rx="14" fill="#1C1815" />
    <rect x="4" y="4" width="56" height="56" rx="11" stroke="#D4943A" strokeOpacity="0.32" strokeWidth="1.5" />
    <g transform="translate(13, 14)">
      <path d="M2 10.5L34.5 2.5L36.5 9.8L4 17.8L2 10.5Z" fill="#D4943A" />
      <path d="M9 8.8L13.5 7.7L11.5 15.9L7 17L9 8.8Z" fill="#1C1815" />
      <path d="M19 6.3L23.5 5.2L21.5 13.4L17 14.5L19 6.3Z" fill="#1C1815" />
      <path d="M29 3.9L33.5 2.8L31.5 11L27 12.1L29 3.9Z" fill="#1C1815" />
      <rect x="2" y="18" width="34" height="19" rx="2.5" fill="#E3A84F" />
      <rect x="6.5" y="22.5" width="25" height="2.2" rx="1.1" fill="#1C1815" />
      <circle cx="13" cy="30.5" r="3.4" fill="#1C1815" />
      <circle cx="25" cy="30.5" r="3.4" fill="#1C1815" />
      <rect x="13" y="27.1" width="12" height="1.5" fill="#1C1815" />
      <rect x="13" y="32.4" width="12" height="1.5" fill="#1C1815" />
    </g>
  </svg>
);
