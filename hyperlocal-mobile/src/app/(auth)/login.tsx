import React from 'react';
import { AuthLoginScreen } from '../../components/AuthLoginScreen';

export default function CustomerLoginRoute() {
  return <AuthLoginScreen requiredRole="CUSTOMER" />;
}
