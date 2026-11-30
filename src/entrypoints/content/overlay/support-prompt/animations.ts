import { keyframes } from '@emotion/react'

// Emotion registers keyframes directly in the Shadow DOM cache, outside Chakra's style normalization.
export const supportCardEnter = keyframes({
  from: { opacity: 0, transform: 'translateY(-10px) scale(0.96)' },
  to: { opacity: 1, transform: 'translateY(0) scale(1)' },
})

export const supportBadgeSway = keyframes({
  '0%, 100%': { transform: 'rotate(-6deg) scale(1)' },
  '50%': { transform: 'rotate(4deg) scale(1.04)' },
})

export const supportCupFloat = keyframes({
  '0%, 100%': { transform: 'translateY(0) rotate(-3deg)' },
  '50%': { transform: 'translateY(-2.5px) rotate(3deg)' },
})

export const supportSparkleTwinkle = keyframes({
  '0%, 100%': { opacity: 0.4, transform: 'scale(0.8) rotate(-12deg)' },
  '50%': { opacity: 1, transform: 'scale(1.2) rotate(14deg)' },
})
