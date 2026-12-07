const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const FONT_SHIM = path.resolve(__dirname, 'src/native/rnWithFonts.js');
const APP_SRC = [path.resolve(__dirname, 'src') + path.sep, path.resolve(__dirname, 'App.tsx')];

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * App code that imports 'react-native' gets src/native/rnWithFonts.js instead,
 * which adds the web fonts (Inter, Outfit) to Text and TextInput (7 Dec 2026).
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  resolver: {
    resolveRequest: (context, moduleName, platform) => {
      const from = context.originModulePath;
      if (moduleName === 'react-native' && from !== FONT_SHIM && APP_SRC.some(p => from.startsWith(p))) {
        return { type: 'sourceFile', filePath: FONT_SHIM };
      }
      return context.resolveRequest(context, moduleName, platform);
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
