import type { GroupColor, GroupIcon } from '../../shared/worktreeGroups'

const icon = (...children: React.JSX.Element[]): React.JSX.Element => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
)

/** One 14×14 line icon per group icon key, drawn like the other sidebar icons. */
export const GROUP_ICON_SVG: Record<GroupIcon, React.JSX.Element> = {
  folder: icon(<path key="a" d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />),
  pause: icon(<circle key="a" cx="12" cy="12" r="9" />, <path key="b" d="M10 9v6M14 9v6" />),
  lock: icon(<rect key="a" x="5" y="11" width="14" height="10" rx="2" />, <path key="b" d="M8 11V7a4 4 0 0 1 8 0v4" />),
  flask: icon(<path key="a" d="M9 3h6M10 3v6l-5.5 9.5A1.6 1.6 0 0 0 5.9 21h12.2a1.6 1.6 0 0 0 1.4-2.5L14 9V3" />, <path key="b" d="M7.5 15h9" />),
  lightbulb: icon(<path key="a" d="M9 18h6M10 21h4" />, <path key="b" d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" />),
  bug: icon(<rect key="a" x="8" y="7" width="8" height="13" rx="4" />, <path key="b" d="M9 4l1.5 3M15 4l-1.5 3M4 11h4M16 11h4M4 17h4M16 17h4M12 11v9" />),
  star: icon(<path key="a" d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" />),
  flag: icon(<path key="a" d="M5 21V4M5 4h11l-2 4 2 4H5" />),
  clock: icon(<circle key="a" cx="12" cy="12" r="9" />, <path key="b" d="M12 7v5l3 2" />),
  rocket: icon(<path key="a" d="M12 15l-3-3c1.5-4.5 4.5-8 10-9-1 5.5-4.5 8.5-9 10z" />, <path key="b" d="M9 12H5l2-4h4M12 15v4l4-2v-4M5 19c0-2 1-3 2-3s2 1 2 2-1 2-4 1z" />),
  eye: icon(<path key="a" d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />, <circle key="b" cx="12" cy="12" r="3" />),
  bookmark: icon(<path key="a" d="M6 3h12v18l-6-4-6 4z" />),
  inbox: icon(<path key="a" d="M3 13l3-8h12l3 8v6H3z" />, <path key="b" d="M3 13h5l1 3h6l1-3h5" />),
  archive: icon(<rect key="a" x="3" y="4" width="18" height="5" rx="1" />, <path key="b" d="M5 9v11h14V9M10 13h4" />),
  tag: icon(<path key="a" d="M3 12V4h8l10 10-8 8z" />, <circle key="b" cx="7.5" cy="8.5" r="1.2" />),
  heart: icon(<path key="a" d="M12 20s-8-4.7-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6.3-8 11-8 11z" />)
}

export const GROUP_ICON_LABEL: Record<GroupIcon, string> = {
  folder: 'Dossier', pause: 'Pause', lock: 'Cadenas', flask: 'Fiole', lightbulb: 'Ampoule', bug: 'Bogue', star: 'Étoile', flag: 'Drapeau',
  clock: 'Horloge', rocket: 'Fusée', eye: 'Œil', bookmark: 'Marque-page', inbox: 'Boîte de réception', archive: 'Archive', tag: 'Étiquette', heart: 'Cœur'
}

export const GROUP_COLOR_LABEL: Record<GroupColor, string> = {
  gray: 'Gris', red: 'Rouge', orange: 'Orange', yellow: 'Jaune', green: 'Vert', teal: 'Bleu-vert', blue: 'Bleu', purple: 'Violet'
}

/** The icon of a group, in its colour. */
export function GroupIconMark(props: { icon: GroupIcon; color: GroupColor }): React.JSX.Element {
  return (
    <span className="wt-group-icon" data-testid="group-icon" data-icon={props.icon} data-color={props.color} style={{ color: `var(--group-${props.color})` }}>
      {GROUP_ICON_SVG[props.icon]}
    </span>
  )
}
