// Rows from older Workers leave the count NULL. An existing menu orders one portion.
export const lunchCount = (prefix = 'p.') =>
  `CASE WHEN ${prefix}lunch_type>0 THEN coalesce(${prefix}lunch_quantity,1) ELSE 0 END`;

export const lunchOrderJson = (prefix = 'p.') =>
  `coalesce(${prefix}lunch_orders, CASE WHEN ${prefix}lunch_type>0 THEN json_array(
    json_object('menuNumber',${prefix}lunch_type,'quantity',${lunchCount(prefix)})) ELSE '[]' END)`;

export const lunchQuantityForMenu = (menu: string | number, prefix = 'p.') =>
  `coalesce((SELECT orders.value->>'$.quantity' FROM json_each(${lunchOrderJson(prefix)}) orders
    WHERE orders.value->>'$.menuNumber'=(${menu})),0)`;
