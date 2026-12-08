import { createNavigationContainerRef } from '@react-navigation/native';
import { BackHandler, NativeEventSubscription } from 'react-native';

export const navigationRef = createNavigationContainerRef<any>();

/**
 * Where Back should go after jumping from a stack screen (Notifications) into
 * one of the bottom tabs. Opening a tab pops the stack screen, so without this
 * Back would land on Home instead of where the person came from.
 */
let returnTo: { screen: string; tab: string } | null = null;
let backSub: NativeEventSubscription | null = null;
const dropBack = () => { backSub?.remove(); backSub = null; };
// Android runs the newest back listener first, and the navigator and screens
// add theirs as the tab opens, so ours is (re)added just after that.
const armBack = () => setTimeout(() => {
  if (!returnTo) return;
  dropBack();
  backSub = BackHandler.addEventListener('hardwareBackPress', () => goToReturnTarget());
}, 400);
export const setReturnTo = (screen: string, tab: string) => { returnTo = { screen, tab }; armBack(); };
export const clearReturnTo = () => { returnTo = null; dropBack(); };
/** Forget the target once the person has moved off that tab. */
export function forgetReturnIfLeft() {
  if (!returnTo || !navigationRef.isReady()) return;
  const cur = navigationRef.getCurrentRoute()?.name;
  if (cur && cur !== returnTo.tab && cur !== returnTo.screen) clearReturnTo();
  else if (cur === returnTo.tab) armBack();
}
/** Goes back to the remembered screen if the person is still on that tab; true if it did. */
export function goToReturnTarget(navigation: any = navigationRef): boolean {
  if (!returnTo) return false;
  const cur = navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name : undefined;
  const target = returnTo;
  returnTo = null;
  dropBack();
  if (cur !== target.tab) return false;
  navigation.navigate(target.screen);
  return true;
}

export const TAB_SCREENS = new Set(['Home', 'Attendance', 'Projects', 'Leaves', 'Profile']);

/**
 * Safely navigates to a screen whether it is a top-level Stack screen
 * or nested inside MainTabs, regardless of where in the component hierarchy
 * or navigator tree this is invoked from.
 */
export function navigateTo(navigation: any, screen: string, params?: any) {
  if (TAB_SCREENS.has(screen)) {
    const routeNames = navigation?.getState?.()?.routeNames;
    // If the current navigator directly hosts this tab (e.g. we are already inside MainTabs)
    if (Array.isArray(routeNames) && routeNames.includes(screen)) {
      navigation.navigate(screen, params);
    } else {
      // If we are in the root stack (or another nested stack), target MainTabs
      navigation.navigate('MainTabs', {
        screen,
        params,
      });
    }
  } else {
    // Stack screen
    navigation.navigate(screen, params);
  }
}

/**
 * Back, or Home when there is nothing to go back to (a screen opened straight
 * from a notification, a deep link or a reload). A bare goBack() there throws
 * "GO_BACK was not handled by any navigator".
 */
export function safeGoBack(navigation: any) {
  if (goToReturnTarget(navigation)) return;
  if (navigation?.canGoBack?.()) navigation.goBack();
  else navigateTo(navigation, 'Home');
}
