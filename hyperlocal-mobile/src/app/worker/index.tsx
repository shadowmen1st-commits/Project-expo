import React from 'react';
import { Redirect } from 'expo-router';

export default function WorkerRoute() {
  return <Redirect href="/(worker)/dashboard" />;
}
