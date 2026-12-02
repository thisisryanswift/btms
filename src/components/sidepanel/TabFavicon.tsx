import { useEffect, useState } from 'react';

interface TabFaviconProps {
  favicon?: string;
  className?: string;
}

export function TabFavicon({ favicon, className = 'w-3.5 h-3.5' }: TabFaviconProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [favicon]);

  if (!favicon || hasError) {
    return (
      <svg
        data-testid="favicon-fallback"
        className={`${className} flex-shrink-0 text-gray-400 dark:text-gray-500`}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9"
        />
      </svg>
    );
  }

  return (
    <img
      src={favicon}
      alt=""
      className={`${className} flex-shrink-0 rounded-sm`}
      loading="lazy"
      onError={() => setHasError(true)}
    />
  );
}
