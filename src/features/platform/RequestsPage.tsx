import PaymentsPage from "./PaymentsPage";

/** Platform Requests inbox (owner 2027-01-01): plan + payment
 *  requests first, same reviewed money actions as Payment
 *  verification — one implementation, two homes. */
export default function RequestsPage() {
  return <PaymentsPage variant="requests" />;
}
