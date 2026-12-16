import React from 'react';
import Svg, { Defs, LinearGradient, Stop, Path, Circle } from 'react-native-svg';

/** The Document Vault mark from the web header (shield-folder with keyhole), 16 Dec 2026. */
export default function VaultLogo({ size = 24 }: { size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="8 4 48 58" fill="none">
      <Defs>
        <LinearGradient id="vTab" x1="10" y1="7" x2="54" y2="18" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#0055D4" /><Stop offset="0.52" stopColor="#0B78EE" /><Stop offset="1" stopColor="#14AD78" />
        </LinearGradient>
        <LinearGradient id="vBlueTop" x1="10" y1="14" x2="42" y2="26" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#29ADFF" /><Stop offset="1" stopColor="#0A6CE8" />
        </LinearGradient>
        <LinearGradient id="vBlueLeft" x1="10" y1="22" x2="33" y2="60" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#0044AD" /><Stop offset="0.45" stopColor="#0D7AF2" /><Stop offset="1" stopColor="#1E96FF" />
        </LinearGradient>
        <LinearGradient id="vGreenRight" x1="46" y1="13" x2="40" y2="54" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#4AE5A8" /><Stop offset="0.55" stopColor="#18B880" /><Stop offset="1" stopColor="#0B845A" />
        </LinearGradient>
        <LinearGradient id="vGreenBottom" x1="54" y1="32" x2="26" y2="56" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#3FE0A2" /><Stop offset="0.6" stopColor="#15AE79" /><Stop offset="1" stopColor="#0A7550" />
        </LinearGradient>
      </Defs>
      <Path d="M10 11.5C10 8.462 12.462 6 15.5 6H24.2C25.9 6 27.5 6.78 28.55 8.12L30.8 11H48.5C51.538 11 54 13.462 54 16.5V33.5C54 45.8 44.6 55.2 33.4 59.4C32.5 59.75 31.5 59.75 30.6 59.4C19.4 55.2 10 45.8 10 33.5V11.5Z" fill="url(#vTab)" />
      <Path d="M36 13.5H48.5C51.538 13.5 54 15.962 54 19V33.5C54 44.2 46.5 52.8 36.8 57.6L28.5 47.5L36 13.5Z" fill="url(#vGreenRight)" />
      <Path d="M10 19C10 15.962 12.462 13.5 15.5 13.5H37.2C41.8 13.5 45.4 17.2 45.4 21.8V26.5H18.5C13.8 26.5 10 29.8 10 34.2V19Z" fill="url(#vBlueTop)" />
      <Path d="M20 22.5C20 20.843 21.343 19.5 23 19.5H37.2L44 26.3V43.5C44 45.157 42.657 46.5 41 46.5H23C21.343 46.5 20 45.157 20 43.5V22.5Z" fill="#FFFFFF" />
      <Path d="M37.2 19.5V24.5C37.2 25.494 38.006 26.3 39 26.3H44L37.2 19.5Z" fill="#CBD5E1" />
      <Circle cx="32" cy="31.2" r="3.1" fill="#0D2644" />
      <Path d="M30.4 33.2H33.6L34.5 39.8C34.6 40.4 34.15 40.9 33.55 40.9H30.45C29.85 40.9 29.4 40.4 29.5 39.8L30.4 33.2Z" fill="#0D2644" />
      <Path d="M54 30.5C54 42.8 45.2 52.8 34.2 58.6C31.2 56.8 27.6 53.4 25.4 48.6C34.8 47.4 47.6 40.8 54 30.5Z" fill="url(#vGreenBottom)" />
      <Path d="M10 28.5C10 23.8 13.8 20.5 18.5 20.5H20V41.5C20 48.2 25.8 54.6 33.4 59.4C32.5 59.75 31.5 59.75 30.6 59.4C19.4 55.2 10 45.8 10 33.5V28.5Z" fill="url(#vBlueLeft)" />
    </Svg>
  );
}
