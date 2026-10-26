export function undoActionLabel(action: string) {
  if (action === 'payment_receipt.create') return '撤回到款';
  if (action === 'delivery_order.created') return '撤回发货';
  if (action === 'goods_receipt.confirm') return '撤回收货';
  if (action === 'contract.start_performance') return '撤销开始执行';
  if (action === 'contract.cancel') return '撤销作废';
  if (action === 'contract.sign' || action === 'contract.sign_with_win') return '撤销签署';
  return '撤销合同完成';
}
