/** Any button on the landing opens the one order sheet (OrderSheet) with this. */
export const ORDER_EVENT = "pk:order";

export function openOrder() {
  window.dispatchEvent(new Event(ORDER_EVENT));
}
