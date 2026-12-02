export const TAB_GROUP_BADGE_CLASSES: Record<string, string> = {
  grey: 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200',
  red: 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200',
  yellow: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/60 dark:text-yellow-200',
  green: 'bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-900/60 dark:text-pink-200',
  purple: 'bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200',
  cyan: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/60 dark:text-cyan-200',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-900/60 dark:text-orange-200',
};

export function getTabGroupBadgeClass(color?: string): string {
  if (!color) return TAB_GROUP_BADGE_CLASSES.grey;
  return TAB_GROUP_BADGE_CLASSES[color.toLowerCase()] ?? TAB_GROUP_BADGE_CLASSES.grey;
}
