import { OWN_TAB_SCREENS, SCREEN_TITLE, type ScreenId } from '@aipso/contracts';

/** M3 và M8 mở tab riêng để đặt cạnh code; các màn còn lại dùng chung một tab chính. */
export function placementOf(screen: ScreenId): { panelKey: 'main' | ScreenId; title: string } {
  return { panelKey: OWN_TAB_SCREENS.includes(screen) ? screen : 'main', title: `AIPSO: ${SCREEN_TITLE[screen]}` };
}
