/** A settings page: its title, what it is for, then its cards. */
export function SettingsPage({ title, intro, children }: { title: string; intro: React.ReactNode; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="settings-page" aria-label={title}>
      <h3>{title}</h3>
      <p className="settings-intro">{intro}</p>
      {children}
    </section>
  )
}
