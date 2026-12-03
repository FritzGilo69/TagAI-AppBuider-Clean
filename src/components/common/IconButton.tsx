import React from 'react';
import { Tooltip } from './Tooltip';

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: React.ReactNode;
  label: string;
  tooltip?: string;
  tooltipPosition?: 'top' | 'bottom' | 'left' | 'right';
  variant?: 'ghost' | 'surface' | 'accent';
  size?: 'sm' | 'md' | 'lg';
}

export const IconButton: React.FC<IconButtonProps> = ({
  icon,
  label,
  tooltip,
  tooltipPosition = 'top',
  variant = 'ghost',
  size = 'md',
  className = '',
  disabled,
  ...props
}) => {
  const sizeClasses = {
    sm: 'w-7 h-7 text-[16px]',
    md: 'w-8 h-8 text-[18px]',
    lg: 'w-9 h-9 text-[20px]',
  }[size];

  const variantClasses = {
    ghost: 'bg-transparent hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]',
    surface: 'bg-[var(--surface)] hover:bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)]',
    accent: 'bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90',
  }[variant];

  const buttonElement = (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      className={`inline-flex items-center justify-center rounded-[8px] transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${sizeClasses} ${variantClasses} ${className}`}
      {...props}
    >
      {icon}
    </button>
  );

  if (tooltip || label) {
    return (
      <Tooltip content={tooltip || label} position={tooltipPosition}>
        {buttonElement}
      </Tooltip>
    );
  }

  return buttonElement;
};
