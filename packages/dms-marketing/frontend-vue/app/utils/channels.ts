/** Icon and bar colour of each acquisition channel, in one place. */
export interface ChannelStyle {
  icon: string
  bar: string
}

const NEUTRAL_STYLE: ChannelStyle = {
  icon: 'i-ph-question',
  bar: 'bg-(--ui-border-accented)',
}

/**
 * A categorical palette: six hues told apart in both themes, none of them the
 * green and orange that mean "good" and "watch out" elsewhere in the module.
 */
const CHANNEL_STYLES = new Map<string, ChannelStyle>(
  Object.entries({
    direct: { icon: 'i-ph-arrow-elbow-down-right', bar: 'bg-primary' },
    organic: {
      icon: 'i-ph-magnifying-glass',
      bar: 'bg-blue-600 dark:bg-blue-400',
    },
    email: {
      icon: 'i-ph-envelope-simple',
      bar: 'bg-(--ui-color-secondary-600) dark:bg-(--ui-color-secondary-400)',
    },
    referral: {
      icon: 'i-ph-link',
      bar: 'bg-(--ui-color-warning-500) dark:bg-(--ui-color-warning-300)',
    },
    social: {
      icon: 'i-ph-share-network',
      bar: 'bg-pink-600 dark:bg-pink-400',
    },
    paid: {
      icon: 'i-ph-currency-eur',
      bar: 'bg-slate-700 dark:bg-slate-300',
    },
  }),
)

export function channelStyle(channel: string): ChannelStyle {
  return CHANNEL_STYLES.get(channel) ?? NEUTRAL_STYLE
}
