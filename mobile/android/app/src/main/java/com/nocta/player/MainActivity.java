package com.nocta.player;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NoctaNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
