// Keep the entire server letter (including digraphs) and distinct ASCII privacy markers.
export function answers(letter: string) {
  return {
    shared: letter + 'Shared',
    draft: letter + 'AnaDraft',
    ana: letter + 'AnaOnly',
    boris: letter + 'BorisOnly',
    extra: letter + 'Extra',
  };
}
