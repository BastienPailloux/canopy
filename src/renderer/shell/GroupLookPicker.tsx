import { GROUP_COLORS, GROUP_ICONS, type GroupColor, type GroupIcon, type WorktreeGroup } from '../../shared/worktreeGroups'
import { GROUP_COLOR_LABEL, GROUP_ICON_LABEL, GROUP_ICON_SVG } from './groupIcons'
import { Popover, type Anchor } from './Popover'

/** « Icône et couleur… »: applied on each click, closed by Escape or a click outside. */
export function GroupLookPicker(props: { at: Anchor; group: WorktreeGroup; onLook: (look: { icon?: GroupIcon; color?: GroupColor }) => void; onClose: () => void }): React.JSX.Element {
  const { group } = props
  return (
    <Popover at={props.at} onClose={props.onClose} className="look-pop" role="dialog" label={`Icône et couleur de ${group.name}`} testId="group-look">
      <div className="look-icons" role="group" aria-label="Icône">
        {GROUP_ICONS.map((icon) => (
          <button key={icon} className="look-icon" aria-label={GROUP_ICON_LABEL[icon]} title={GROUP_ICON_LABEL[icon]} aria-pressed={icon === group.icon}
            style={{ color: `var(--group-${group.color})` }} data-testid={`look-icon-${icon}`} onClick={() => props.onLook({ icon })}>
            {GROUP_ICON_SVG[icon]}
          </button>
        ))}
      </div>
      <div className="look-colors" role="group" aria-label="Couleur">
        {GROUP_COLORS.map((color) => (
          <button key={color} className="look-color" aria-label={GROUP_COLOR_LABEL[color]} title={GROUP_COLOR_LABEL[color]} aria-pressed={color === group.color}
            style={{ background: `var(--group-${color})` }} data-testid={`look-color-${color}`} onClick={() => props.onLook({ color })} />
        ))}
      </div>
    </Popover>
  )
}
