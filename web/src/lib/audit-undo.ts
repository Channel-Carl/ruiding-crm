export function undoActionLabel(action: string) {
  if (action === 'payment_receipt.create') return '撤回到款';
  if (action === 'delivery_order.created') return '撤回发货';
  if (action === 'goods_receipt.confirm') return '撤回收货';
  return '撤销合同完成';
}
