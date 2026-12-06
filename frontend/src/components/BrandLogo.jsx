import React from 'react';
import shadowmenLogo from '../assets/shadowmen-logo.png';

const SIZE_MAP = {
    xs: { box: 'w-7 h-7 rounded-lg p-1', text: 'text-base' },
    sm: { box: 'w-9 h-9 rounded-xl p-1', text: 'text-xl' },
    md: { box: 'w-11 h-11 rounded-xl p-1.5', text: 'text-2xl' },
    lg: { box: 'w-14 h-14 rounded-2xl p-2', text: 'text-3xl' },
};

export const BrandLogo = ({
    size = 'sm',
    showWordmark = true,
    dark = false,
    className = '',
}) => {
    const s = SIZE_MAP[size] || SIZE_MAP.sm;

    return (
        <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
            <span
                className={`${s.box} inline-flex items-center justify-center shrink-0 shadow-sm border border-[#FFC928]/40`}
                style={{
                    background: 'linear-gradient(135deg, #FFC928 0%, #FF7A00 100%)',
                }}
            >
                <img
                    src={shadowmenLogo}
                    alt="SHADOWMEN logo"
                    className="w-full h-full object-contain"
                />
            </span>
            {showWordmark && (
                <span
                    className={`font-extrabold tracking-tight ${s.text} ${
                        dark ? 'text-white' : 'text-[#0B192C]'
                    }`}
                >
                    SHADOW<span className="text-[#FF7A00]">MEN</span>
                </span>
            )}
        </span>
    );
};

export default BrandLogo;
