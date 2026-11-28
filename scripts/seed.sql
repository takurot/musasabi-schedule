INSERT OR IGNORE INTO teams (id,name) VALUES ('team-musasabi-demo','架空むささびチーム');
--> statement-breakpoint
INSERT OR IGNORE INTO members(id,team_id,last_name,first_name,furigana,grade,group_name) VALUES
('demo-member-01','team-musasabi-demo','架空','選手01','あお せんしゅ',1,'赤'),
('demo-member-02','team-musasabi-demo','架空','選手02','いし せんしゅ',2,'青'),
('demo-member-03','team-musasabi-demo','架空','選手03','うえ せんしゅ',3,'赤'),
('demo-member-04','team-musasabi-demo','架空','選手04','えの せんしゅ',4,'青'),
('demo-member-05','team-musasabi-demo','架空','選手05','おか せんしゅ',5,'赤'),
('demo-member-06','team-musasabi-demo','架空','選手06','かさ せんしゅ',6,'青'),
('demo-member-07','team-musasabi-demo','架空','選手07','きた せんしゅ',1,'赤'),
('demo-member-08','team-musasabi-demo','架空','選手08','くり せんしゅ',2,'青'),
('demo-member-09','team-musasabi-demo','架空','選手09','けや せんしゅ',3,'赤'),
('demo-member-10','team-musasabi-demo','架空','選手10','こま せんしゅ',4,'青'),
('demo-member-11','team-musasabi-demo','架空','選手11','さか せんしゅ',5,'赤'),
('demo-member-12','team-musasabi-demo','架空','選手12','しら せんしゅ',6,'青'),
('demo-member-13','team-musasabi-demo','架空','選手13','すぎ せんしゅ',1,'赤'),
('demo-member-14','team-musasabi-demo','架空','選手14','せき せんしゅ',2,'青'),
('demo-member-15','team-musasabi-demo','架空','選手15','そら せんしゅ',3,'赤'),
('demo-member-16','team-musasabi-demo','架空','選手16','たか せんしゅ',4,'青'),
('demo-member-17','team-musasabi-demo','架空','選手17','ちば せんしゅ',5,'赤'),
('demo-member-18','team-musasabi-demo','架空','選手18','つき せんしゅ',6,'青'),
('demo-member-19','team-musasabi-demo','架空','選手19','てら せんしゅ',1,'赤'),
('demo-member-20','team-musasabi-demo','架空','選手20','とよ せんしゅ',2,'青'),
('demo-member-21','team-musasabi-demo','架空','選手21','なか せんしゅ',3,'赤'),
('demo-member-22','team-musasabi-demo','架空','選手22','にし せんしゅ',4,'青'),
('demo-member-23','team-musasabi-demo','架空','選手23','ぬま せんしゅ',5,'赤'),
('demo-member-24','team-musasabi-demo','架空','選手24','ねの せんしゅ',6,'青'),
('demo-member-25','team-musasabi-demo','架空','選手25','のは せんしゅ',1,'赤'),
('demo-member-26','team-musasabi-demo','架空','選手26','はな せんしゅ',2,'青'),
('demo-member-27','team-musasabi-demo','架空','選手27','ひら せんしゅ',3,'赤'),
('demo-member-28','team-musasabi-demo','架空','選手28','ふじ せんしゅ',4,'青'),
('demo-member-29','team-musasabi-demo','架空','選手29','ほし せんしゅ',5,'赤'),
('demo-member-30','team-musasabi-demo','架空','選手30','まつ せんしゅ',6,'青');
--> statement-breakpoint
INSERT OR IGNORE INTO lunch_menus(team_id,menu_number) VALUES ('team-musasabi-demo',1),('team-musasabi-demo',2),('team-musasabi-demo',3),('team-musasabi-demo',4),('team-musasabi-demo',5);
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-01','team-musasabi-demo','練習試合','practice_game','2026-12-06','09:00','11:00','架空グラウンド',1,1,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-02','team-musasabi-demo','午後練習','practice','2026-12-06','13:00','15:00','架空グラウンド',0,0,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-03','team-musasabi-demo','低学年練習','practice','2026-12-08','09:00','11:00','架空グラウンド',1,0,'grades','[1]','scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-04','team-musasabi-demo','対象なしの説明会','other','2026-12-10','09:00','11:00','架空グラウンド',0,0,'groups','["緑"]','scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-05','team-musasabi-demo','赤グループ練習','practice','2026-12-12','09:00','11:00','架空グラウンド',1,1,'groups','["赤"]','scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-06','team-musasabi-demo','冬の大会','official_game','2026-12-13','09:00','11:00','架空グラウンド',1,1,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-07','team-musasabi-demo','定例練習','practice','2026-12-16','09:00','11:00','架空グラウンド',1,1,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-08','team-musasabi-demo','説明会','other','2026-12-17','09:00','11:00','架空グラウンド',0,0,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-09','team-musasabi-demo','交流試合','practice_game','2026-12-19','09:00','11:00','架空グラウンド',1,1,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-10','team-musasabi-demo','定例練習','practice','2026-12-20','09:00','11:00','架空グラウンド',0,0,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-11','team-musasabi-demo','冬の練習','practice','2026-12-23','09:00','11:00','架空グラウンド',1,1,'all',NULL,'cancelled');
--> statement-breakpoint
INSERT OR IGNORE INTO events(id,team_id,title,event_type,event_date,start_time,end_time,location,carpool_enabled,lunch_enabled,target_type,target_filter,status) VALUES ('demo-event-12','team-musasabi-demo','今年最後の大会','official_game','2026-12-26','09:00','11:00','架空グラウンド',1,1,'all',NULL,'scheduled');
--> statement-breakpoint
INSERT OR IGNORE INTO event_participants(team_id,event_id,member_id)
SELECT e.team_id,e.id,m.id FROM events e JOIN members m ON m.team_id=e.team_id
WHERE e.team_id='team-musasabi-demo' AND e.id BETWEEN 'demo-event-01' AND 'demo-event-12'
  AND m.id BETWEEN 'demo-member-01' AND 'demo-member-30' AND m.status='active'
  AND (e.target_type='all' OR EXISTS (
    SELECT 1 FROM json_each(e.target_filter) AS target
    WHERE (e.target_type='grades' AND target.value=m.grade)
       OR (e.target_type='groups' AND target.value=m.group_name)
  ));
--> statement-breakpoint
INSERT OR IGNORE INTO event_lunch_menus(team_id,event_id,menu_number,name)
SELECT e.team_id,e.id,l.menu_number,l.name FROM events e JOIN lunch_menus l ON l.team_id=e.team_id
WHERE e.team_id='team-musasabi-demo' AND e.id BETWEEN 'demo-event-01' AND 'demo-event-12' AND e.lunch_enabled=1;
