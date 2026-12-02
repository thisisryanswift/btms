import React, { useState, useRef, useEffect } from 'react';

export interface DropdownItem {
    label: string;
    onClick: () => void;
    icon?: React.ReactNode;
    variant?: 'default' | 'danger' | 'success';
    disabled?: boolean;
}

export interface DropdownProps {
    trigger: React.ReactNode;
    items: DropdownItem[];
    align?: 'left' | 'right';
}

export function Dropdown({ trigger, items, align = 'right' }: DropdownProps) {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isOpen) return;

        const handleClickOutside = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);

    const toggleOpen = (event: React.MouseEvent) => {
        event.stopPropagation();
        setIsOpen((prev) => !prev);
    };

    let triggerNode: React.ReactNode;
    if (React.isValidElement<{ onClick?: (e: React.MouseEvent) => void; 'aria-haspopup'?: string; 'aria-expanded'?: boolean }>(trigger)) {
        const existingOnClick = trigger.props.onClick;
        triggerNode = React.cloneElement(trigger, {
            onClick: (event: React.MouseEvent) => {
                existingOnClick?.(event);
                toggleOpen(event);
            },
            'aria-haspopup': 'menu',
            'aria-expanded': isOpen,
        });
    } else {
        triggerNode = (
            <button
                type="button"
                onClick={toggleOpen}
                aria-haspopup="menu"
                aria-expanded={isOpen}
            >
                {trigger}
            </button>
        );
    }

    return (
        <div className="relative inline-block text-left" ref={containerRef}>
            {triggerNode}

            {isOpen && (
                <div
                    className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} mt-1.5 w-52 rounded-md shadow-lg bg-white dark:bg-gray-800 ring-1 ring-black ring-opacity-5 dark:ring-gray-700 z-30 overflow-hidden`}
                >
                    <div className="py-1" role="menu" aria-orientation="vertical">
                        {items.map((item, index) => (
                            <button
                                key={`${item.label}-${index}`}
                                type="button"
                                disabled={item.disabled}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    item.onClick();
                                    setIsOpen(false);
                                }}
                                className={`flex items-center w-full px-3 py-2 text-xs font-medium text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${item.variant === 'danger'
                                        ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20'
                                        : item.variant === 'success'
                                            ? 'text-green-600 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/20'
                                            : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                                    }`}
                                role="menuitem"
                            >
                                {item.icon && <span className="mr-2.5 flex-shrink-0">{item.icon}</span>}
                                <span className="truncate">{item.label}</span>
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
