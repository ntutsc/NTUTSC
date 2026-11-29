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

export function publishedDirectory(value, socialValue) {
  if (!value) return [];
  const rows = JSON.parse(value);
  if (!Array.isArray(rows) || rows.some(p => !p.name || !p.contactEmail || !Array.isArray(p.departments) || !Array.isArray(p.clubs))) {
    throw Error('公開名冊格式不正確。');
  }
  if (!socialValue) return rows;
  const social = new Map(JSON.parse(socialValue).map(p => [p.email.toLowerCase(), p]));
  return rows.map(row => {
    const match = social.get(row.contactEmail.toLowerCase());
    if (match?.name !== row.name) return row;
    return {...row, lineId:match.lineId, instagram:match.instagram};
  });
}
