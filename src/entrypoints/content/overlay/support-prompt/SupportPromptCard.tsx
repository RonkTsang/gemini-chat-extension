import { Box, Button, CloseButton, Heading, HStack, Icon, Portal, Text, VStack } from '@chakra-ui/react'
import { useId } from 'react'
import { FaHeart } from 'react-icons/fa'
import { LuArrowRight } from 'react-icons/lu'
import { useColorModeValue } from '@/components/ui/color-mode'
import { t } from '@/utils/i18n'
import {
  supportBadgeSway,
  supportCardEnter,
  supportCupFloat,
  supportSparkleTwinkle,
} from './animations'

export const SUPPORT_PROMPT_Z_INDEX = 2147483647

interface SupportPromptCardProps {
  onOpenSupport: () => void
  onDismiss: () => void
}

const cardPalette = {
  light: {
    border: '#efd9e3',
    glow: 'rgba(236, 72, 153, 0.09)',
    badgeBg: '#fae8f0',
    sparklePrimary: '#db2777',
    sparkleSecondary: '#f59e0b',
    ctaBg: '#f1d9e5',
    ctaHover: '#eccbdd',
    ctaText: '#4c1b35',
    heart: '#c25e87',
  },
  dark: {
    border: '#513745',
    glow: 'rgba(244, 114, 182, 0.14)',
    badgeBg: '#472c3c',
    sparklePrimary: '#f472b6',
    sparkleSecondary: '#fbbf24',
    ctaBg: '#58374b',
    ctaHover: '#694158',
    ctaText: '#ffe4ef',
    heart: '#f472b6',
  },
}

export function SupportPromptCard({ onOpenSupport, onDismiss }: SupportPromptCardProps) {
  const titleId = useId()
  const descriptionId = useId()
  const palette = useColorModeValue(cardPalette.light, cardPalette.dark)

  return (
    <Portal>
      <Box
        role="region"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        data-gpk-support-prompt="card"
        position="fixed"
        top="64px"
        right="16px"
        zIndex={SUPPORT_PROMPT_Z_INDEX}
        w="332px"
        maxW="calc(100vw - 32px)"
        bg="bg.panel"
        color="fg"
        borderWidth="1px"
        borderColor={palette.border}
        borderRadius="2xl"
        shadow="xl"
        overflow="hidden"
        pointerEvents="auto"
        css={{
          animation: `${supportCardEnter} 260ms cubic-bezier(0.23, 1, 0.32, 1) both`,
          '& [data-support-badge]': {
            animation: `${supportBadgeSway} 4s ease-in-out infinite`,
          },
          '& [data-support-cup]': {
            animation: `${supportCupFloat} 2.8s ease-in-out infinite`,
          },
          '& [data-support-sparkle]': {
            animation: `${supportSparkleTwinkle} 2.4s ease-in-out infinite`,
          },
          '& [data-support-sparkle="secondary"]': {
            animationDelay: '-1.2s',
          },
          '@media (prefers-reduced-motion: reduce)': {
            animation: 'none',
            '& [data-support-badge], & [data-support-cup], & [data-support-sparkle]': {
              animation: 'none',
            },
          },
        }}
      >
        {/* Subtle warm corner aura */}
        <Box
          aria-hidden="true"
          position="absolute"
          inset={0}
          pointerEvents="none"
          css={{
            background: `radial-gradient(140px circle at 28px 26px, ${palette.glow}, transparent 75%)`,
          }}
        />

        <CloseButton
          position="absolute"
          top="2.5"
          right="2.5"
          size="2xs"
          aria-label={t('supportPrompt.closeLabel')}
          onClick={onDismiss}
        />

        <VStack position="relative" align="stretch" gap="3" p="4">
          {/* Playful header */}
          <HStack align="center" gap="3" pr="6">
            <Box
              aria-hidden="true"
              position="relative"
              w="40px"
              h="40px"
              flexShrink={0}
              display="grid"
              placeItems="center"
            >
              <Box
                position="absolute"
                inset={0}
                bg={palette.badgeBg}
                borderRadius="xl"
                data-support-badge
              />
              <Box
                as="span"
                position="relative"
                fontSize="20px"
                lineHeight={1}
                data-support-cup
              >
                ☕
              </Box>
              <Box
                as="span"
                position="absolute"
                top="-3px"
                right="-4px"
                fontSize="11px"
                lineHeight={1}
                color={palette.sparklePrimary}
                data-support-sparkle="primary"
              >
                ✦
              </Box>
              <Box
                as="span"
                position="absolute"
                bottom="-2px"
                left="-4px"
                fontSize="9px"
                lineHeight={1}
                color={palette.sparkleSecondary}
                data-support-sparkle="secondary"
              >
                ✦
              </Box>
            </Box>

            <Heading
              as="h3"
              id={titleId}
              fontSize="sm"
              fontWeight="semibold"
              lineHeight="1.35"
              letterSpacing="-0.01em"
              color="fg"
            >
              {t('supportPrompt.title')}
            </Heading>
          </HStack>

          {/* Body copy */}
          <Text
            id={descriptionId}
            fontSize="xs"
            color="fg.muted"
            lineHeight="1.65"
          >
            {t('supportPrompt.description')}
          </Text>

          {/* Actions */}
          <HStack gap="2" pt="0.5" wrap="wrap" align="center">
            <Button
              size="xs"
              borderRadius="lg"
              bg={palette.ctaBg}
              color={palette.ctaText}
              _hover={{ bg: palette.ctaHover, transform: 'translateY(-1px)' }}
              _active={{ transform: 'translateY(0)' }}
              fontWeight="semibold"
              px="3"
              transition="transform 150ms cubic-bezier(0.23, 1, 0.32, 1), background-color 150ms ease"
              css={{
                '@media (prefers-reduced-motion: reduce)': {
                  transition: 'none',
                  transform: 'none',
                },
              }}
              onClick={onOpenSupport}
            >
              <Icon as={FaHeart} boxSize="12px" color={palette.heart} aria-hidden="true" />
              <Text as="span">{t('supportPrompt.supportAction')}</Text>
              <LuArrowRight aria-hidden="true" size={13} />
            </Button>

            <Button
              size="xs"
              variant="ghost"
              color="fg.muted"
              fontWeight="normal"
              _hover={{ color: 'fg', bg: 'bg.subtle' }}
              onClick={onDismiss}
            >
              {t('supportPrompt.dismissAction')}
            </Button>
          </HStack>

          <Text fontSize="2xs" color="fg.subtle" lineHeight="1.2">
            {t('supportPrompt.footnote')}
          </Text>
        </VStack>
      </Box>
    </Portal>
  )
}
