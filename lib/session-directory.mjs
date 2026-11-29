// Profiles are public by explicit publication. Login and approval roles are managed separately.
export function sessionMembers(members, directory) {
  const listed = new Map(members.map(member => [member.email, {...member}]));
  for (const profile of directory) {
    const email = profile.contactEmail.toLowerCase();
    const member = listed.get(email) || [...listed.values()].find(item => item.name === profile.name);
    if (member) {
      member.published = profile;
    } else {
      listed.set(email, {name: profile.name, email, state: 'active', published: profile});
    }
  }
  return [...listed.values()].filter(member => member.state === 'active');
}

export function publishedDirectory(value) {
  if (!value) return [];
  const rows = JSON.parse(value);
  if (!Array.isArray(rows) || rows.some(p => !p.name || !p.contactEmail || !Array.isArray(p.departments) || !Array.isArray(p.clubs))) {
    throw Error('公開名冊格式不正確。');
  }
  return rows;
}
