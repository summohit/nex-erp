/**
 * Web fonts across the whole app (7 Dec 2026): Inter for text, Outfit for headings.
 * Metro sends every `import ... from 'react-native'` inside src/ and App.tsx here
 * (see metro.config.js). Everything is passed through from react-native as is;
 * only Text and TextInput are wrapped to pick the font from fontWeight and fontSize.
 * A style that sets its own fontFamily (e.g. monospace) is left alone.
 */
const React = require('react');
const RN = require('react-native');

const INTER = {
  100: 'Inter-Regular', 200: 'Inter-Regular', 300: 'Inter-Regular', 400: 'Inter-Regular', normal: 'Inter-Regular',
  500: 'Inter-Medium', 600: 'Inter-SemiBold', 700: 'Inter-Bold', bold: 'Inter-Bold', 800: 'Inter-Bold', 900: 'Inter-Bold',
};
const OUTFIT = { 500: 'Outfit-Medium', 600: 'Outfit-SemiBold', 700: 'Outfit-Bold', bold: 'Outfit-Bold', 800: 'Outfit-Bold', 900: 'Outfit-Bold' };

function withFont(style) {
  const flat = RN.StyleSheet.flatten(style) || {};
  if (flat.fontFamily) return style;
  const w = String(flat.fontWeight == null ? '400' : flat.fontWeight);
  const size = Number(flat.fontSize == null ? 14 : flat.fontSize);
  // Headings (large and bold) use Outfit, like the web.
  const fontFamily = size >= 17 && OUTFIT[w] ? OUTFIT[w] : INTER[w] || 'Inter-Regular';
  // The weight is in the file; Android would otherwise fake-bold it again.
  return [style, { fontFamily, fontWeight: 'normal' }];
}

const Text = React.forwardRef((props, ref) => React.createElement(RN.Text, { ...props, ref, style: withFont(props.style) }));
Text.displayName = 'Text';
const TextInput = React.forwardRef((props, ref) => React.createElement(RN.TextInput, { ...props, ref, style: withFont(props.style) }));
TextInput.displayName = 'TextInput';
TextInput.State = RN.TextInput.State;

// Pass everything else through lazily, the same way react-native's index does.
const out = {};
for (const key of Object.keys(RN)) {
  Object.defineProperty(out, key, { enumerable: true, configurable: true, get: () => RN[key] });
}
Object.defineProperty(out, 'Text', { enumerable: true, value: Text });
Object.defineProperty(out, 'TextInput', { enumerable: true, value: TextInput });
module.exports = out;
