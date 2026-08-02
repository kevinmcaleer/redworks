-- Element counts per process map, for the map list page.
--
-- Expressed as raw SQL rather than three ORM queries because it is a single
-- aggregate pass, and it doubles as the worked example of the .sql-file
-- convention (issue #20).
--
-- Parameters:
--   :organization_id  scope the results to one organization
SELECT
    m.id AS map_id,
    m.name,
    m.version,
    m.status,
    COUNT(DISTINCT n.id) AS node_count,
    COUNT(DISTINCT e.id) AS edge_count,
    COUNT(DISTINCT s.id) AS swimlane_count
FROM process_maps m
LEFT JOIN nodes n ON n.map_id = m.id
LEFT JOIN edges e ON e.map_id = m.id
LEFT JOIN swimlanes s ON s.map_id = m.id
WHERE m.organization_id = :organization_id
GROUP BY m.id, m.name, m.version, m.status
ORDER BY m.created_at DESC;
