import { computed } from 'vue'
import { useMediaQuery, useWindowSize } from '@vueuse/core'
import { useUiStore } from '../stores/ui'

/** The width below which the room renders the phone shell. */
export const MOBILE_LAYOUT_BREAKPOINT = 768

export function usePhoneLayout() {
  const { width } = useWindowSize()
  const phoneLandscape = useMediaQuery('(orientation: landscape) and (max-height: 500px) and (pointer: coarse)')
  return computed(() => width.value < MOBILE_LAYOUT_BREAKPOINT || phoneLandscape.value)
}

/** The phone shell is also available in the desktop mobile preview. */
export function useIsMobileLayout() {
  const ui = useUiStore()
  const phoneLayout = usePhoneLayout()
  return computed(() => ui.forceMobileLayout || phoneLayout.value)
}
