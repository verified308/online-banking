import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  inputRef?: React.Ref<HTMLInputElement>;
}

export const PasswordInput: React.FC<PasswordInputProps> = ({
  inputRef,
  className,
  ...rest
}) => {
  const [visible, setVisible] = useState(false);

  return (
    <div className="password-field-wrap">
      <input
        ref={inputRef}
        type={visible ? 'text' : 'password'}
        className={className ? `password-field-input ${className}` : 'password-field-input'}
        {...rest}
      />
      <button
        type="button"
        className="password-eye-btn"
        onClick={() => setVisible(prev => !prev)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        title={visible ? 'Hide' : 'Show'}
      >
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
};
