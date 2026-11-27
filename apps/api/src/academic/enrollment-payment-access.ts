/** A direct subject assignment cannot bypass a pending course enrollment. */
export function withoutPendingEnrollmentPayment(studentId: string) {
  return {
    enrollments: {
      none: {
        studentId,
        status: 'ACTIVE' as const,
        paymentConfirmation: 'PENDING_PAYMENT' as const,
      },
    },
  };
}
