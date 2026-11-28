INSERT INTO teams (id, name) VALUES ('team-e2e-other', '架空第二チーム');
INSERT INTO members (id, team_id, last_name, first_name, grade)
VALUES ('other-member', 'team-e2e-other', '別組', '選手', 3);
INSERT INTO events (id, team_id, title, event_type, event_date)
VALUES ('other-event', 'team-e2e-other', '第二チーム予定', 'practice', '2026-12-07');
INSERT INTO event_participants (team_id, event_id, member_id, attendance)
VALUES ('team-e2e-other', 'other-event', 'other-member', 'absent');
