interface FilterControlsProps {
    selectedTags: string[];
    availableTags: string[];
    onToggleTag: (tag: string) => void;
}

export function FilterControls({
    selectedTags,
    availableTags,
    onToggleTag
}: FilterControlsProps) {
    if (availableTags.length === 0) {
        return null;
    }

    return (
        <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center space-x-2">
                <span className="text-gray-500 dark:text-gray-400">Tags:</span>
                <div className="flex flex-wrap gap-1">
                    {availableTags.map(tag => (
                        <button
                            key={tag}
                            onClick={() => onToggleTag(tag)}
                            className={`px-2 py-0.5 rounded transition-colors ${selectedTags.includes(tag)
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
                                }`}
                        >
                            {tag}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}
