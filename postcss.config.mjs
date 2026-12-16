import tailwindcss from '@tailwindcss/postcss';

/**
 * PostCSS plugin hardening content-script Shadow DOM CSS:
 * 1. Converts rem units -> px (1rem = 16px) so host page `html { font-size }` never scales the popover.
 * 2. Namespaces Tailwind v4 `--tw-*` custom properties and `@property --tw-*` rules to `--glossa-tw-*`
 *    so hoisting @property into host pages using Tailwind v3 never causes type/gradient conflicts.
 */
function glossaShadowHarden() {
  return {
    postcssPlugin: 'glossa-shadow-harden',
    Once(root) {
      const from = root.source?.input?.from ?? '';
      if (!from.includes('shadow-popover.css')) return;

      root.walkAtRules('property', (atRule) => {
        if (atRule.params.startsWith('--tw-')) {
          atRule.params = atRule.params.replace(/^--tw-/, '--glossa-tw-');
        }
      });

      root.walkAtRules('media', (atRule) => {
        if (atRule.params.includes('rem')) {
          atRule.params = atRule.params.replace(
            /(-?\d*\.?\d+)rem\b/g,
            (_, num) => `${Number((parseFloat(num) * 16).toFixed(4))}px`,
          );
        }
      });

      root.walkDecls((decl) => {
        if (decl.prop.startsWith('--tw-')) {
          decl.prop = decl.prop.replace(/^--tw-/, '--glossa-tw-');
        }
        if (decl.value.includes('--tw-')) {
          decl.value = decl.value.replace(/--tw-/g, '--glossa-tw-');
        }
        if (decl.value.includes('rem')) {
          decl.value = decl.value.replace(
            /(-?\d*\.?\d+)rem\b/g,
            (_, num) => `${Number((parseFloat(num) * 16).toFixed(4))}px`,
          );
        }
      });
    },
  };
}
glossaShadowHarden.postcss = true;

export default {
  plugins: [tailwindcss(), glossaShadowHarden()],
};
