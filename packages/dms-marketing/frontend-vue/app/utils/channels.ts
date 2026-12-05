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
 * The categorical data palette: six distinct steps, told apart in both themes,
 * leaving out `data-2` (orange) and `data-6` (green), which mean "watch out"
 * and "good" elsewhere in the module.
 */
const CHANNEL_STYLES = new Map<string, ChannelStyle>(
  Object.entries({
    direct: { icon: 'i-ph-arrow-elbow-down-right', bar: 'bg-data-1' },
    organic: { icon: 'i-ph-magnifying-glass', bar: 'bg-data-3' },
    email: { icon: 'i-ph-envelope-simple', bar: 'bg-data-7' },
    referral: { icon: 'i-ph-link', bar: 'bg-data-4' },
    social: { icon: 'i-ph-share-network', bar: 'bg-data-5' },
    paid: { icon: 'i-ph-currency-eur', bar: 'bg-data-8' },
  }),
)

export function channelStyle(channel: string): ChannelStyle {
  return CHANNEL_STYLES.get(channel) ?? NEUTRAL_STYLE
}
