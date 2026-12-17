const c = (n) => `rgb(var(--${n}) / <alpha-value>)`;
export default { content: ['./index.html','./src/**/*.{ts,tsx}'],
  theme: { extend: { colors: { bg:c('bg'), card:c('card'), primary:c('primary'), secondary:c('secondary'), ink:c('ink'), aqua:c('aqua'), iris:c('iris') },
  boxShadow: { soft: '0 8px 24px rgb(var(--shadow) / 0.25)', glow: '0 0 24px rgb(var(--iris) / 0.45)' } } } };
